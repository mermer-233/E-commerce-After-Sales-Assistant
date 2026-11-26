import { createSupportTools } from "../src/lib/support-tools";
import { afterAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import {
  seedShop,
  shopSnapshot,
  receiveRequest,
  receiveSampleRequest,
  openRequest,
  advanceRequest,
} from "../src/lib/shop";
import {
  caseView,
  propose,
  decide,
  beginRun,
  finishRun,
} from "../src/lib/store";
import { commerceTools } from "../src/lib/agents/commerce-tools";
import { sampleRequest } from "../src/lib/shop-samples";
import { resolveMode } from "../src/lib/agents/registry";
const owners: string[] = [];
it("申请中的问题驱动自动编排，而不是让老板选择 Agent", () => {
  const prefix = "请核查这份售后申请，并提出合适的处理方案。\n";
  for (const [number, mode] of [
    ["LOCAL-1001", "workflow"],
    ["LOCAL-1006", "tool"],
    ["LOCAL-1008", "group-chat"],
  ]) {
    expect(
      resolveMode(
        "auto",
        prefix + sampleRequest({ number, item: "演示杯" })!.description,
      ).mode,
    ).toBe(mode);
  }
});
async function fixture() {
  const owner = "shop-test-" + randomUUID();
  owners.push(owner);
  await seedShop(owner);
  return { owner, ...(await shopSnapshot(owner)) };
}
afterAll(async () => {
  for (const owner of owners) {
    await db().query(
      "DELETE FROM aftersales WHERE order_id IN (SELECT id FROM shop_orders WHERE owner=$1)",
      [owner],
    );
    await db().query("DELETE FROM shop_stock_movements WHERE owner=$1", [
      owner,
    ]);
    await db().query(
      "DELETE FROM replacements WHERE case_id IN (SELECT id FROM cases WHERE owner=$1)",
      [owner],
    );
    await db().query("DELETE FROM cases WHERE owner=$1", [owner]);
    await db().query("DELETE FROM shop_orders WHERE owner=$1", [owner]);
    await db().query("DELETE FROM shop_inventory WHERE owner=$1", [owner]);
  }
  await db().end();
});
it("店铺初始化幂等且没有自动生成售后申请", async () => {
  const f = await fixture();
  await seedShop(f.owner);
  expect((await shopSnapshot(f.owner)).orders).toHaveLength(11);
  expect(f.requests).toHaveLength(0);
});
it("申请并发打开只有一张工单，真实诉求传入上下文", async () => {
  const f = await fixture();
  const id = await receiveRequest(
    f.owner,
    f.orders[0].id,
    1,
    "一个杯口破损，希望补发",
  );
  const [a, b] = await Promise.all([
    openRequest(f.owner, id),
    openRequest(f.owner, id),
  ]);
  expect(a).toBe(b);
  const v = await caseView(a, f.owner);
  expect(v.customerReport.description).toContain("杯口破损");
  expect(v.policy.referenceDate).toBe(new Date().toISOString().slice(0, 10));
  await expect(
    receiveRequest(f.owner, f.orders[0].id, 1, "重复申请"),
  ).rejects.toThrow("已有");
});
it("老板确认到发货到收货闭环，禁止提前完成与重复发货", async () => {
  const f = await fixture();
  const id = await receiveRequest(f.owner, f.orders[0].id, 1, "一个杯子破损");
  const c = await openRequest(f.owner, id);
  const p = await propose(c, f.owner, 1, "一个杯子破损");
  expect(p.assigned_role).toBe("manager");
  await expect(decide(c, f.owner, p.id, true, "support")).rejects.toThrow(
    "主管",
  );
  await expect(
    advanceRequest(f.owner, id, "ship", "发货", "顺丰", "DEMO1"),
  ).rejects.toThrow("已批准");
  await decide(c, f.owner, p.id, true, "manager");
  expect((await shopSnapshot(f.owner)).requests[0].progress).toBe(
    "ready_to_ship",
  );
  await expect(advanceRequest(f.owner, id, "resolve", "完成")).rejects.toThrow(
    "先登记",
  );
  await advanceRequest(
    f.owner,
    id,
    "ship",
    "人工录入测试运单",
    "演示快递",
    "DEMO1",
  );
  await expect(
    advanceRequest(f.owner, id, "ship", "重复", "演示快递", "DEMO2"),
  ).rejects.toThrow("未发货");
  expect((await caseView(c, f.owner)).aftersales.tracking).toBe("DEMO1");
  await advanceRequest(f.owner, id, "resolve", "老板确认顾客已收货");
  expect((await shopSnapshot(f.owner)).requests[0].progress).toBe("resolved");
  await expect(advanceRequest(f.owner, id, "resume", "重开")).rejects.toThrow(
    "已结束",
  );
});
it("共享库存并发审批不超卖且重复批准不重复扣减", async () => {
  const f = await fixture();
  await db().query(
    "UPDATE shop_orders SET order_data=jsonb_set(order_data,'{delivered}',to_jsonb($2::text)) WHERE id=$1",
    [f.orders[4].id, new Date().toISOString().slice(0, 10)],
  );
  const cases = [];
  for (const o of [f.orders[0], f.orders[4]]) {
    const a = await receiveRequest(f.owner, o.id, 1, "破损");
    const c = await openRequest(f.owner, a);
    cases.push({ c, p: await propose(c, f.owner, 1, "破损") });
  }
  await db().query(
    "UPDATE shop_inventory SET available=1 WHERE owner=$1 AND sku='MUG-SAGE'",
    [f.owner],
  );
  const result = await Promise.allSettled(
    cases.map((x) => decide(x.c, f.owner, x.p.id, true, "manager")),
  );
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const winner = cases[result.findIndex((r) => r.status === "fulfilled")];
  await decide(winner.c, f.owner, winner.p.id, true, "manager");
  expect((await caseView(winner.c, f.owner)).stock).toBe(0);
  expect(
    (
      await db().query("SELECT * FROM shop_stock_movements WHERE owner=$1", [
        f.owner,
      ])
    ).rows,
  ).toHaveLength(1);
});
it("跨申请累计补发不超过购买数量", async () => {
  const f = await fixture();
  const a = await receiveRequest(f.owner, f.orders[0].id, 2, "两个都破损");
  const c = await openRequest(f.owner, a);
  const p = await propose(c, f.owner, 2, "两个都破损");
  await decide(c, f.owner, p.id, true, "manager");
  await advanceRequest(f.owner, a, "ship", "发货", "演示", "DEMO2");
  await advanceRequest(f.owner, a, "resolve", "收货");
  await expect(
    receiveRequest(f.owner, f.orders[0].id, 1, "再补一个"),
  ).rejects.toThrow("历史补发");
});
it("申请归属、数量、超期和关闭后的工具写入受限制", async () => {
  const f = await fixture();
  await expect(
    receiveRequest("other", f.orders[0].id, 1, "破损"),
  ).rejects.toThrow("不存在");
  await expect(
    receiveRequest(f.owner, f.orders[0].id, 3, "破损"),
  ).rejects.toThrow("数量");
  const a = await receiveRequest(f.owner, f.orders[4].id, 1, "破损");
  await expect(openRequest("other", a)).rejects.toThrow("不存在");
  const c = await openRequest(f.owner, a);
  await expect(propose(c, f.owner, 1, "破损")).rejects.toThrow("30-day");
  await advanceRequest(f.owner, a, "close", "已解释超期，顾客接受不补发");
  await expect(propose(c, f.owner, 1, "破损")).rejects.toThrow("不在处理中");
});
it("等待顾客回复暂停方案写入，补充回复保存到 Agent 上下文", async () => {
  const f = await fixture();
  const a = await receiveRequest(f.owner, f.orders[0].id, 1, "杯子有问题");
  const c = await openRequest(f.owner, a);
  await advanceRequest(f.owner, a, "wait", "请确认破损情况");
  await expect(propose(c, f.owner, 1, "破损")).rejects.toThrow("不在处理中");
  await advanceRequest(f.owner, a, "resume", "顾客确认一个杯口破损");
  expect((await caseView(c, f.owner)).customerReport).toMatchObject({
    customerReply: "顾客确认一个杯口破损",
  });
});
it("店铺缺货不返回旧固定补货日期", async () => {
  const f = await fixture();
  const a = await receiveRequest(f.owner, f.orders[3].id, 1, "玻璃杯破损");
  const c = await openRequest(f.owner, a);
  const t = commerceTools(c, f.owner);
  const result = await t.getRestockSchedule.execute!(
    {},
    { toolCallId: "test", messages: [], context: {} },
  );
  expect(result).toMatchObject({ planned: [] });
});
it("无需补发的咨询可标记解决，待审方案不能跳过老板决策", async () => {
  const f = await fixture();
  const a = await receiveRequest(
    f.owner,
    f.orders[0].id,
    1,
    "咨询杯子清洁方法",
  );
  await openRequest(f.owner, a);
  await advanceRequest(
    f.owner,
    a,
    "resolve",
    "已提供清洁说明，顾客确认解决，无需补发",
  );
  expect((await shopSnapshot(f.owner)).requests[0].progress).toBe("resolved");
  const b = await receiveRequest(f.owner, f.orders[1].id, 1, "破损");
  const c = await openRequest(f.owner, b);
  await propose(c, f.owner, 1, "破损");
  await expect(
    advanceRequest(f.owner, b, "resolve", "不能跳过审核"),
  ).rejects.toThrow("待审方案");
});

it("信息缺失案例不虚构数量，补充后才允许方案写入", async () => {
  const f = await fixture();
  const o = f.orders.find((o) => o.number === "LOCAL-1006");
  const id = await receiveSampleRequest(f.owner, o.id);
  const c = await openRequest(f.owner, id);
  expect((await caseView(c, f.owner)).customerReport.quantity).toBeNull();
  await expect(propose(c, f.owner, 1, "未确认数量")).rejects.toThrow(
    "缺少顾客确认",
  );
  await advanceRequest(f.owner, id, "wait", "请确认哪个杯子及破损数量");
  await expect(
    advanceRequest(f.owner, id, "resume", "一只杯子破损"),
  ).rejects.toThrow("确认的涉及数量");
  await advanceRequest(
    f.owner,
    id,
    "resume",
    "一只杯口破损",
    undefined,
    undefined,
    1,
  );
  expect((await caseView(c, f.owner)).customerReport.quantity).toBe(1);
  expect((await propose(c, f.owner, 1, "顾客确认一只杯口破损")).status).toBe(
    "pending",
  );
});
it("历史进度与重复申请有数据库依据，不允许再补发", async () => {
  const f = await fixture();
  for (const number of ["LOCAL-1009", "LOCAL-1010"]) {
    const o = f.orders.find((o) => o.number === number);
    const id = await receiveSampleRequest(f.owner, o.id);
    const c = await openRequest(f.owner, id);
    const v = await caseView(c, f.owner);
    expect(v.order.serviceHistory?.tracking).toContain("DEMO-HISTORY");
    expect(v.historicalReplaced).toBe(number === "LOCAL-1009" ? 1 : 2);
    await expect(propose(c, f.owner, 1, "重复补发")).rejects.toThrow(
      number === "LOCAL-1009" ? "仅查询或咨询" : "历史补发",
    );
  }
});
it("普通咨询无需补发，新增案例均能接收并打开", async () => {
  const f = await fixture();
  for (const number of ["LOCAL-1007", "LOCAL-1008", "LOCAL-1011"]) {
    const o = f.orders.find((o) => o.number === number);
    const id = await receiveSampleRequest(f.owner, o.id);
    const c = await openRequest(f.owner, id);
    const v = await caseView(c, f.owner);
    expect(v.customerReport.description).toContain("期望处理");
    if (number === "LOCAL-1011") {
      await expect(propose(c, f.owner, 1, "不该补发")).rejects.toThrow(
        "仅查询或咨询",
      );
      await advanceRequest(f.owner, id, "resolve", "已解释规格，顾客确认解决");
    } else expect(v.stock).toBe(0);
  }
});

async function exchangeFixture() {
  const f = await fixture();
  const order = f.orders.find((o) => o.number === "LOCAL-1008")!;
  const requestId = await receiveSampleRequest(f.owner, order.id);
  const caseId = await openRequest(f.owner, requestId);
  return { ...f, requestId, caseId };
}
it("换款：原款缺货时生成方案，等待回复可审核，老板承担差价只扣替代库存", async () => {
  const f = await exchangeFixture();
  await advanceRequest(f.owner, f.requestId, "wait", "等待确认替代款");
  const p = await propose(
    f.caseId,
    f.owner,
    1,
    "原款破损，选择奶油白",
    undefined,
    { sku: "MUG-CREAM", payer: "merchant" },
  );
  expect(p.exchange).toMatchObject({
    differenceCents: 1000,
    unitPriceCents: 8900,
    payer: "merchant",
  });
  expect((await shopSnapshot(f.owner)).requests[0].progress).toBe("review");
  const again = await propose(f.caseId, f.owner, 1, "重试同一方案", undefined, {
    sku: "MUG-CREAM",
    payer: "merchant",
  });
  expect(again.id).toBe(p.id);
  const r = await decide(
    f.caseId,
    f.owner,
    p.id,
    true,
    "manager",
    p.review_version,
    {
      customerConsented: true,
      paymentReceived: false,
      note: "顾客确认奶油白，老板承担差价",
    },
  );
  expect(r?.fulfilled_sku).toBe("MUG-CREAM");
  expect(r?.settlement).toMatchObject({ paymentStatus: "not_required" });
  expect((await caseView(f.caseId, f.owner)).stock).toBe(0);
  const cream = (
    await db().query(
      "SELECT available FROM shop_inventory WHERE owner=$1 AND sku='MUG-CREAM'",
      [f.owner],
    )
  ).rows[0];
  expect(cream.available).toBe(7);
  await decide(f.caseId, f.owner, p.id, true, "manager", p.review_version);
  expect(
    (
      await db().query(
        "SELECT available FROM shop_inventory WHERE owner=$1 AND sku='MUG-CREAM'",
        [f.owner],
      )
    ).rows[0].available,
  ).toBe(7);
  await advanceRequest(
    f.owner,
    f.requestId,
    "ship",
    "发出奶油白",
    "模拟快递",
    "EXCHANGE-001",
  );
  await advanceRequest(f.owner, f.requestId, "resolve", "顾客确认收到奶油白");
  expect((await shopSnapshot(f.owner)).requests[0].state).toBe("resolved");
});
it("换款：顾客愿付不等于已收款，顾客同意及人工收款均须核实", async () => {
  const f = await exchangeFixture();
  await advanceRequest(f.owner, f.requestId, "wait", "等待顾客回复");
  const p = await propose(f.caseId, f.owner, 1, "选择奶油白", undefined, {
    sku: "MUG-CREAM",
    payer: "customer",
  });
  await expect(
    decide(f.caseId, f.owner, p.id, true, "manager", p.review_version, {
      customerConsented: false,
      paymentReceived: true,
      note: "不能代替顾客同意",
    }),
  ).rejects.toThrow("顾客同意");
  await expect(
    decide(f.caseId, f.owner, p.id, true, "manager", p.review_version, {
      customerConsented: true,
      paymentReceived: false,
      note: "顾客说可以付",
    }),
  ).rejects.toThrow("已收款");
  expect((await caseView(f.caseId, f.owner)).aftersales.state).toBe(
    "waiting_customer",
  );
  expect((await caseView(f.caseId, f.owner)).receipt).toBeNull();
  const receipt = await decide(
    f.caseId,
    f.owner,
    p.id,
    true,
    "manager",
    p.review_version,
    {
      customerConsented: true,
      paymentReceived: true,
      note: "模拟人工收款凭据 TEST-001，已核实10元",
    },
  );
  expect(receipt?.settlement).toMatchObject({
    paymentStatus: "manually_received",
    differenceCents: 1000,
  });
});
it("换款：拒绝越权、陈旧版本和更换已保存的商品或承担方", async () => {
  const f = await exchangeFixture();
  await expect(
    propose(f.caseId, "other", 1, "选择奶油白", undefined, {
      sku: "MUG-CREAM",
      payer: "merchant",
    }),
  ).rejects.toThrow("not found");
  const p = await propose(f.caseId, f.owner, 1, "选择奶油白", undefined, {
    sku: "MUG-CREAM",
    payer: "merchant",
  });
  await expect(
    propose(f.caseId, f.owner, 1, "改承担方", undefined, {
      sku: "MUG-CREAM",
      payer: "customer",
    }),
  ).rejects.toThrow("different");
  await expect(
    decide(f.caseId, f.owner, p.id, true, "support", p.review_version),
  ).rejects.toThrow("主管");
  await expect(
    decide(f.caseId, f.owner, p.id, true, "manager", p.review_version + 1),
  ).rejects.toThrow("状态已变化");
});
it("换款：无库存、超期、超量或无效商品均不保存方案", async () => {
  const f = await exchangeFixture();
  await expect(
    propose(f.caseId, f.owner, 2, "超量", undefined, {
      sku: "MUG-CREAM",
      payer: "merchant",
    }),
  ).rejects.toThrow("申请数量");
  await expect(
    propose(f.caseId, f.owner, 1, "假商品", undefined, {
      sku: "FAKE",
      payer: "merchant",
    }),
  ).rejects.toThrow("其他商品");
  await db().query(
    "UPDATE shop_inventory SET available=0 WHERE owner=$1 AND sku='MUG-CREAM'",
    [f.owner],
  );
  await expect(
    propose(f.caseId, f.owner, 1, "替代款也缺货", undefined, {
      sku: "MUG-CREAM",
      payer: "merchant",
    }),
  ).rejects.toThrow("stock");
  await db().query(
    "UPDATE shop_inventory SET available=8 WHERE owner=$1 AND sku='MUG-CREAM'",
    [f.owner],
  );
  await db().query(
    "UPDATE cases SET order_data=jsonb_set(order_data,'{delivered}',to_jsonb('2000-01-01'::text)) WHERE id=$1",
    [f.caseId],
  );
  await expect(
    propose(f.caseId, f.owner, 1, "超期", undefined, {
      sku: "MUG-CREAM",
      payer: "merchant",
    }),
  ).rejects.toThrow("30-day");
  expect((await caseView(f.caseId, f.owner)).proposal).toBeNull();
});
it("换款：并发审批不超卖替代商品库存，失败事务不生成凭证", async () => {
  const f = await exchangeFixture();
  const otherRequest = await receiveSampleRequest(
    f.owner,
    f.orders.find((o) => o.number === "LOCAL-1007")!.id,
  );
  const otherCase = await openRequest(f.owner, otherRequest);
  await db().query(
    "UPDATE shop_inventory SET available=1 WHERE owner=$1 AND sku='MUG-CREAM'",
    [f.owner],
  );
  const proposals = await Promise.all(
    [f.caseId, otherCase].map((id) =>
      propose(id, f.owner, 1, "换奶油白", undefined, {
        sku: "MUG-CREAM",
        payer: "merchant",
      }),
    ),
  );
  const results = await Promise.allSettled(
    proposals.map((p) =>
      decide(p.case_id, f.owner, p.id, true, "manager", p.review_version, {
        customerConsented: true,
        paymentReceived: false,
        note: "顾客确认，老板承担",
      }),
    ),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(
    (
      await db().query(
        "SELECT available FROM shop_inventory WHERE owner=$1 AND sku='MUG-CREAM'",
        [f.owner],
      )
    ).rows[0].available,
  ).toBe(0);
});

it("订单工具可保存换款草案，业务阻止返回明确原因而非专家异常", async () => {
  const f = await exchangeFixture();
  const run = await beginRun(f.caseId, f.owner, {
    id: randomUUID(),
    role: "user",
    parts: [{ type: "text", text: "选择奶油白陶瓷杯，老板承担差价" }],
  });
  try {
    const tool = createSupportTools(
      f.caseId,
      f.owner,
      run.token,
    ).proposeExchange;
    await db().query(
      "UPDATE shop_inventory SET available=0 WHERE owner=$1 AND sku='MUG-CREAM'",
      [f.owner],
    );
    const blocked = await tool.execute!(
      { sku: "MUG-CREAM", quantity: 1, payer: "merchant", reason: "换奶油白" },
      { toolCallId: "blocked", messages: [], context: {} },
    );
    expect(blocked).toMatchObject({ ok: false });
    expect((await caseView(f.caseId, f.owner)).proposal).toBeNull();
    await db().query(
      "UPDATE shop_inventory SET available=8 WHERE owner=$1 AND sku='MUG-CREAM'",
      [f.owner],
    );
    const saved = await tool.execute!(
      { sku: "MUG-CREAM", quantity: 1, payer: "merchant", reason: "换奶油白" },
      { toolCallId: "saved", messages: [], context: {} },
    );
    expect(saved).toMatchObject({
      ok: true,
      proposal: {
        status: "pending",
        exchange: { sku: "MUG-CREAM", differenceCents: 1000 },
      },
    });
    expect((await caseView(f.caseId, f.owner)).receipt).toBeNull();
  } finally {
    await finishRun(f.caseId, run.token);
  }
});
