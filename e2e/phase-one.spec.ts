import { test, expect } from "@playwright/test";
test("多 Agent 模式随请求发送，专家轨迹可查看且移动端不溢出", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await page.goto("/dev/scenarios");
  await page.getByLabel("演示场景").selectOption("stock");
  if (!page.url().includes("/dev/scenarios")) await page.goto("/dev/scenarios");
  await page.getByRole("button", { name: "新建工单", exact: true }).click();
  await page.waitForURL("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(page.getByLabel("处理方式")).toBeVisible();
  await expect(page.getByLabel("处理方式").locator("option")).toHaveText([
    "自动选择",
    "按需调用专家",
    "补发核查流程",
    "替代方案会商（只读）",
  ]);
  await page.getByLabel("处理方式").selectOption("group-chat");
  let mode = "";
  await page.route("**/api/chat", async (route) => {
    mode = route.request().postDataJSON().mode;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "界面测试拦截模型请求，未调用模型" }),
    });
  });
  await page.getByRole("button", { name: "多方会商", exact: true }).click();
  await expect.poll(() => mode).toBe("group-chat");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  const cases = await (await page.request.get("/api/cases")).json();
  const owner = (await page.context().cookies()).find(
    (c) => c.name === "newcustom_session",
  )!.value;
  const { beginRun, finishRun } = await import("../src/lib/store");
  const { eventForRun, endRun } = await import("../src/lib/runs");
  const { db } = await import("../src/lib/db");
  const run = await beginRun(cases[0].id, owner, {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text: "确定性界面夹具：会商轨迹" }],
  });
  await eventForRun(cases[0].id, run.token, "specialist_completed", {
    agent: "product-discovery",
    invocationId: "ui-fixture",
    text: "确定性界面夹具：可比较替代杯子，未创建方案。",
  });
  await finishRun(cases[0].id, run.token);
  await endRun(run.token, "completed");
  await page.getByRole("button", { name: "运行记录", exact: true }).click();
  await page.locator(".run-row").first().click();
  await expect(page.getByText("专家完成核查", { exact: true })).toBeVisible();
  await expect(
    page.getByText("确定性界面夹具：可比较替代杯子，未创建方案。", {
      exact: true,
    }),
  ).toBeVisible();
  await db().query(
    "UPDATE cases SET messages=$2::jsonb WHERE id=$1 AND owner=$3",
    [
      cases[0].id,
      JSON.stringify([
        {
          id: crypto.randomUUID(),
          role: "assistant",
          parts: [
            {
              type: "tool-runGroupChat",
              toolCallId: "old-empty-summary",
              state: "output-available",
              input: {},
              output: {
                reports: [
                  {
                    agent: "product-discovery",
                    text: "历史专家报告：奶油白陶瓷杯可供比较。",
                  },
                ],
              },
            },
          ],
        },
      ]),
      owner,
    ],
  );
  await page.reload();
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(
    page.getByText("本轮未生成最终文字总结，以下为已返回的专家报告。", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("历史专家报告：奶油白陶瓷杯可供比较。", { exact: true }),
  ).toBeVisible();
  await db().query("DELETE FROM cases WHERE id=$1 AND owner=$2", [
    cases[0].id,
    owner,
  ]);
});
test("Chinese workbench creates and persists a real case", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "每一次处理，都有据可查" }),
  ).toBeVisible();
  if (!page.url().includes("/dev/scenarios")) await page.goto("/dev/scenarios");
  await page.getByRole("button", { name: "新建工单", exact: true }).click();
  await page.waitForURL("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(page.getByText("PP-1001").first()).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(page.getByText("PP-1001").first()).toBeVisible();
  await page.getByRole("button", { name: "工单详情", exact: true }).click();
  await expect(page.getByText("尚未提交方案", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "老板确认", exact: true }).click();
  await expect(page.getByLabel("审核口令")).toBeVisible();
  await page.getByRole("button", { name: "运行记录", exact: true }).click();
  await expect(page.getByText("尚无真实执行记录")).toBeVisible();
});
test("mobile layout does not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await expect(
    page.getByRole("button", { name: "从售后申请开始处理", exact: true }),
  ).toBeVisible();
});

test("seeded proposal and tool evidence use real approval API and remain after reload", async ({
  page,
  browser,
}) => {
  const { propose, beginRun, finishRun } = await import("../src/lib/store");
  const { eventForRun, endRun } = await import("../src/lib/runs");
  const { randomUUID } = await import("node:crypto");
  await page.goto("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  if (!page.url().includes("/dev/scenarios")) await page.goto("/dev/scenarios");
  await page.getByRole("button", { name: "新建工单", exact: true }).click();
  await page.waitForURL("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(page.getByText("PP-1001").first()).toBeVisible();
  const cases = await (await page.request.get("/api/cases")).json();
  const id = cases[0].id;
  const owner = (await page.context().cookies()).find(
    (c) => c.name === "newcustom_session",
  )!.value;
  // Explicit deterministic test fixture, never presented as a real model evaluation.
  const run = await beginRun(id, owner, {
    id: randomUUID(),
    role: "user",
    parts: [{ type: "text", text: "自动化测试：核查破损订单" }],
  });
  await eventForRun(id, run.token, "tool_completed", {
    callId: "test-order",
    tool: "lookupOrder",
    input: { orderNumber: "PP-1001" },
    output: { ok: true, order: { number: "PP-1001" } },
    durationMs: 4,
  });
  await propose(id, owner, 1, "自动化测试：一只陶瓷杯破损", run.token);
  await finishRun(id, run.token);
  await endRun(run.token, "completed");
  await page.reload();
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await page.getByRole("button", { name: "老板确认", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "批准方案", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("审核角色").selectOption("support");
  await page.getByLabel("审核口令").fill(process.env.OPERATOR_TOKEN!);
  await page.getByRole("button", { name: "解锁审核身份" }).click();
  await expect(
    page.getByRole("button", { name: "批准方案", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "批准方案", exact: true }).click();
  await expect(page.getByText(/已生成模拟补发凭证：/)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await page.getByRole("button", { name: "工单详情", exact: true }).click();
  await expect(page.getByText(/已生成模拟补发凭证：/)).toBeVisible();
  await page.getByRole("button", { name: "运行记录", exact: true }).click();
  await page.locator(".run-row").first().click();
  await expect(page.getByText("核查订单", { exact: true })).toBeVisible();
  await page.getByText("查看调用证据", { exact: true }).click();
  await expect(page.locator("pre")).toContainText("PP-1001");
  await page.screenshot({
    path: ".verification/run-detail.png",
    fullPage: true,
  });
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await otherPage.goto("/");
  await otherPage
    .getByRole("button", { name: "售后会话", exact: true })
    .click();
  await otherPage.goto("/dev/scenarios");
  await otherPage
    .getByRole("button", { name: "新建工单", exact: true })
    .click();
  await otherPage.waitForURL("/");
  await otherPage
    .getByRole("button", { name: "售后会话", exact: true })
    .click();
  await expect(otherPage.getByText("PP-1001").first()).toBeVisible();
  expect(
    (
      await other.request.get("http://127.0.0.1:3001/api/runs/" + run.token)
    ).status(),
  ).toBe(404);
  await other.close();
});
test("分级协作：客服拦截、主管补材料、恢复审批与刷新留存", async ({ page }) => {
  const { propose } = await import("../src/lib/store");
  await page.goto("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await page.goto("/dev/scenarios");
  await page.getByLabel("演示场景").selectOption("premium");
  if (!page.url().includes("/dev/scenarios")) await page.goto("/dev/scenarios");
  await page.getByRole("button", { name: "新建工单", exact: true }).click();
  await page.waitForURL("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(page.getByText("PP-1005").first()).toBeVisible();
  const cases = await (await page.request.get("/api/cases")).json();
  const id = cases[0].id;
  const owner = (await page.context().cookies()).find(
    (c) => c.name === "newcustom_session",
  )!.value;
  const p = await propose(id, owner, 1, "自动化测试：高金额商品破损");
  await page.getByRole("button", { name: "老板确认", exact: true }).click();
  await expect(page.getByText("补发金额 ¥699.00")).toBeVisible();
  await page.getByLabel("审核角色").selectOption("support");
  await page.getByLabel("审核口令").fill(process.env.OPERATOR_TOKEN!);
  await page.getByRole("button", { name: "解锁审核身份" }).click();
  await expect(page.getByText("此方案须由主管审核")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "批准方案", exact: true }),
  ).toBeDisabled();
  const denied = await page.request.post("/api/decisions", {
    headers: { origin: "http://127.0.0.1:3001" },
    data: { caseId: id, proposalId: p.id, approved: true, version: 1 },
  });
  expect(denied.status()).toBe(403);
  await page.getByLabel("审核角色").selectOption("manager");
  await page.getByLabel("审核口令").fill(process.env.MANAGER_TOKEN!);
  await page.getByRole("button", { name: "解锁审核身份" }).click();
  await expect(
    page.getByRole("button", { name: "批准方案", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("补充材料要求").fill("请说明开箱时商品破损情况");
  await page.getByRole("button", { name: "要求补充材料", exact: true }).click();
  await expect(page.getByText("等待补充材料", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "批准方案", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("补充材料说明")
    .fill("开箱时发现一只杯子有裂纹，数量确认 1 件");
  await page.getByRole("button", { name: "提交材料并恢复审核" }).click();
  await expect(
    page.getByRole("button", { name: "批准方案", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByText("材料已提交，恢复审核", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: ".verification/collaboration-review.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "批准方案", exact: true }).click();
  await expect(page.getByText(/已生成模拟补发凭证：/)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await page.getByRole("button", { name: "老板确认", exact: true }).click();
  await expect(page.getByText(/已生成模拟补发凭证：/)).toBeVisible();
  await expect(page.getByText("人工批准", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
test("后台定时器在页面关闭后仍升级，主管超时显示提醒", async ({ page }) => {
  test.setTimeout(60000);
  const { propose } = await import("../src/lib/store");
  const { db } = await import("../src/lib/db");
  await page.goto("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  if (!page.url().includes("/dev/scenarios")) await page.goto("/dev/scenarios");
  await page.getByRole("button", { name: "新建工单", exact: true }).click();
  await page.waitForURL("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(page.getByText("PP-1001").first()).toBeVisible();
  const cases = await (await page.request.get("/api/cases")).json();
  const id = cases[0].id;
  const owner = (await page.context().cookies()).find(
    (c) => c.name === "newcustom_session",
  )!.value;
  const p = await propose(id, owner, 1, "自动化测试：后台升级");
  await page.goto("about:blank");
  await db().query(
    "UPDATE proposals SET deadline_at=now()-interval '1 second' WHERE id=$1",
    [p.id],
  );
  // No calls to sweepApprovals here: the running Next server must schedule it.
  await expect
    .poll(
      async () =>
        (
          await db().query("SELECT assigned_role FROM proposals WHERE id=$1", [
            p.id,
          ])
        ).rows[0].assigned_role,
      { timeout: 22000, intervals: [500] },
    )
    .toBe("manager");
  await db().query(
    "UPDATE proposals SET deadline_at=now()-interval '1 second' WHERE id=$1",
    [p.id],
  );
  await expect
    .poll(
      async () =>
        !!(
          await db().query("SELECT overdue_at FROM proposals WHERE id=$1", [
            p.id,
          ])
        ).rows[0].overdue_at,
      { timeout: 22000, intervals: [500] },
    )
    .toBe(true);
  await page.goto("/");
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await page.getByRole("button", { name: "老板确认", exact: true }).click();
  await expect(
    page.getByText(
      "主管审核已超时，请及时处理。系统保留待审，不会自动批准或拒绝。",
    ),
  ).toBeVisible();
  await expect(
    page.getByText("客服超时，已升级主管", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: ".verification/collaboration-overdue.png",
    fullPage: true,
  });
  const v = await (await page.request.get(`/api/cases/${id}`)).json();
  expect(v.proposal.status).toBe("pending");
  expect(v.receipt).toBeNull();
  expect(
    v.events.filter((e: { kind: string }) => e.kind === "review_escalated"),
  ).toHaveLength(1);
});
test.afterAll(async () => {
  const { db } = await import("../src/lib/db");
  await db().end();
});

test("店铺订单、申请、老板审批和发货收货完整衔接", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "加载店铺示例数据" }).click();
  await page
    .getByRole("button", { name: "模拟收到售后申请", exact: true })
    .click();
  await expect(page.getByLabel("关联订单")).toBeVisible();
  await expect(page.getByLabel("关联订单").locator("option")).toHaveCount(11);
  await expect(
    page.getByRole("button", { name: "新建工单", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("关联订单").selectOption({ index: 5 });
  await expect(page.getByLabel("整理好的顾客诉求")).toContainText("待顾客补充");
  await page.getByLabel("关联订单").selectOption({ index: 0 });

  await expect(page.getByRole("textbox", { name: "顾客诉求" })).toHaveCount(0);
  await expect(page.getByLabel("整理好的顾客诉求")).toContainText("杯口破损");
  await page.getByRole("button", { name: "接收这份申请", exact: true }).click();
  await page.getByRole("button", { name: "售后申请", exact: true }).click();
  await page.getByRole("button", { name: "开始处理", exact: true }).click();
  await expect(page.getByLabel("处理方式")).toBeVisible();
  await expect(page.getByText("LOCAL-1001").first()).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "工单处理进度" })
      .locator("[aria-current=step]"),
  ).toContainText("Agent 核查");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: /删除会话：店铺售后申请/ }).click();
  await expect(
    page.getByRole("button", { name: /删除会话：店铺售后申请/ }),
  ).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "售后会话", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /删除会话：店铺售后申请/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "售后申请", exact: true }).click();
  await page.getByRole("button", { name: "打开工单", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /删除会话：店铺售后申请/ }),
  ).toBeVisible();
  const snapshot = await (await page.request.get("/api/shop")).json();
  const row = snapshot.requests[0];
  const owner = (await page.context().cookies()).find(
    (c) => c.name === "newcustom_session",
  )!.value;
  const headers = { origin: "http://127.0.0.1:3001" };
  const unauthorized = await page.request.post("/api/shop", {
    headers,
    data: {
      action: "ship",
      id: row.id,
      note: "不允许未授权发货",
      carrier: "演示",
      tracking: "DEMO",
    },
  });
  expect(unauthorized.status()).toBe(403);
  // Deterministic proposal fixture: no model call or paid usage.
  const { propose } = await import("../src/lib/store");
  await propose(row.case_id, owner, 1, "测试夹具：一个杯口破损");
  await expect(page.getByLabel("当前结果与下一步")).toContainText("等待你确认");
  await expect(
    page
      .getByRole("navigation", { name: "工单处理进度" })
      .locator("[aria-current=step]"),
  ).toContainText("老板确认");
  await page
    .getByRole("button", { name: "查看并确认方案", exact: true })
    .click();
  await page.getByRole("button", { name: "老板确认", exact: true }).click();
  await page.getByLabel("审核角色").selectOption("manager");
  await page.getByLabel("审核口令").fill(process.env.MANAGER_TOKEN!);
  await page.getByRole("button", { name: "解锁审核身份" }).click();
  await page.getByRole("button", { name: "批准方案", exact: true }).click();
  await page.getByRole("button", { name: "售后申请", exact: true }).click();
  await expect(page.getByText("待发货", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "进度详情" }).click();
  await page.getByRole("button", { name: "登记已发货", exact: true }).click();
  await expect(page.locator(".shop-form").getByRole("alert")).toContainText(
    "请先填写操作说明",
  );
  await page.getByLabel("操作说明").fill("人工登记演示运单");
  await page.getByLabel("快递公司").fill("演示快递");
  await page.getByLabel("运单号").fill("DEMO-SHOP-001");
  await page.getByRole("button", { name: "登记已发货", exact: true }).click();
  await expect(
    page.getByText("已发货 · 待确认收货", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("操作说明").fill("老板确认顾客已收货");
  await page.getByRole("button", { name: "标记已解决" }).click();
  await expect(
    page.getByRole("table").getByText("已解决", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "售后申请", exact: true }).click();
  await page.getByLabel("申请状态筛选").selectOption("resolved");
  await expect(
    page.getByRole("table").getByText("已解决", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: ".verification/shop-resolved-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: ".verification/shop-resolved-mobile.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "打开工单", exact: true }).click();
  await expect(
    page
      .getByRole("navigation", { name: "工单处理进度" })
      .locator("[aria-current=step]"),
  ).toContainText("已解决");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  const { db } = await import("../src/lib/db");
  await db().query(
    "DELETE FROM aftersales WHERE order_id IN (SELECT id FROM shop_orders WHERE owner=$1)",
    [owner],
  );
  await db().query("DELETE FROM shop_stock_movements WHERE owner=$1", [owner]);
  await db().query("DELETE FROM replacements WHERE case_id=$1", [row.case_id]);
  await db().query("DELETE FROM cases WHERE owner=$1", [owner]);
  await db().query("DELETE FROM shop_orders WHERE owner=$1", [owner]);
  await db().query("DELETE FROM shop_inventory WHERE owner=$1", [owner]);
});

test("换款方案：顾客承担差价须核实同意和收款，批准扣替代库存并可登记发货", async ({
  page,
}) => {
  await page.goto("/");
  const headers = { origin: "http://127.0.0.1:3001" };
  await page.request.post("/api/shop", { headers, data: { action: "seed" } });
  let snapshot = await (await page.request.get("/api/shop")).json();
  const order = snapshot.orders.find(
    (o: { number: string }) => o.number === "LOCAL-1008",
  );
  const request = await (
    await page.request.post("/api/shop", {
      headers,
      data: { action: "receive-sample", orderId: order.id },
    })
  ).json();
  const opened = await (
    await page.request.post("/api/shop", {
      headers,
      data: { action: "open", id: request.id },
    })
  ).json();
  await page.reload();
  await page.getByRole("button", { name: "老板确认", exact: true }).click();
  await page.getByLabel("审核角色").selectOption("manager");
  await page.getByLabel("审核口令").fill(process.env.MANAGER_TOKEN!);
  await page.getByRole("button", { name: "解锁审核身份" }).click();
  await page.getByLabel("替代商品", { exact: true }).selectOption("MUG-CREAM");
  await page.getByLabel("差价承担方").selectOption("customer");
  await page
    .getByLabel("换款说明")
    .fill("玻璃杯破损，顾客选择奶油白，顾客承担10元差价");
  await page.getByRole("button", { name: "生成换款待审方案" }).click();
  await expect(
    page.getByText("换款补发：奶油白陶瓷杯 × 1", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "批准方案", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("已核实顾客同意此商品、数量及差价安排").check();
  await page
    .getByLabel("换款确认说明")
    .fill("已确认顾客同意，模拟人工收款凭据 TEST-EXCHANGE");
  await expect(
    page.getByRole("button", { name: "批准方案", exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: ".verification/exchange-review.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel("已实际收到顾客差价（人工登记）").check();
  await page.getByRole("button", { name: "批准方案", exact: true }).click();
  await expect(page.getByText("已批准", { exact: true })).toBeVisible();
  const view = await (
    await page.request.get("/api/cases/" + opened.caseId)
  ).json();
  expect(view.receipt.fulfilled_sku).toBe("MUG-CREAM");
  expect(view.receipt.settlement.paymentStatus).toBe("manually_received");
  expect(view.stock).toBe(0);
  snapshot = await (await page.request.get("/api/shop")).json();
  expect(
    snapshot.orders.find((o: { number: string }) => o.number === "LOCAL-1002")
      .available,
  ).toBe(7);
  const shipping = await page.request.post("/api/shop", {
    headers,
    data: {
      action: "ship",
      id: request.id,
      note: "发出换款奶油白",
      carrier: "模拟快递",
      tracking: "EXCHANGE-E2E",
    },
  });
  expect(shipping.ok()).toBe(true);
  const resolved = await page.request.post("/api/shop", {
    headers,
    data: { action: "resolve", id: request.id, note: "确认收到替代款" },
  });
  expect(resolved.ok()).toBe(true);
  const owner = (await page.context().cookies()).find(
    (c) => c.name === "newcustom_session",
  )!.value;
  const { db } = await import("../src/lib/db");
  await db().query(
    "DELETE FROM aftersales WHERE order_id IN (SELECT id FROM shop_orders WHERE owner=$1)",
    [owner],
  );
  await db().query("DELETE FROM shop_stock_movements WHERE owner=$1", [owner]);
  await db().query("DELETE FROM replacements WHERE case_id=$1", [
    opened.caseId,
  ]);
  await db().query("DELETE FROM cases WHERE owner=$1", [owner]);
  await db().query("DELETE FROM shop_orders WHERE owner=$1", [owner]);
  await db().query("DELETE FROM shop_inventory WHERE owner=$1", [owner]);
});
