import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { db } from "./db";
import { DomainError } from "./store";
import { catalogue } from "./agents/commerce-tools";
import { sampleRequest } from "./shop-samples";

export async function receiveSampleRequest(owner: string, orderId: string) {
  const order = (
    await db().query(
      "SELECT order_data FROM shop_orders WHERE id=$1 AND owner=$2",
      [orderId, owner],
    )
  ).rows[0];
  if (!order) throw new DomainError("订单不存在", 404);
  const sample = sampleRequest(order.order_data);
  if (!sample) throw new DomainError("该订单没有预设模拟申请");
  return receiveRequest(
    owner,
    orderId,
    sample.quantity,
    sample.description,
    sample.kind,
  );
}

async function tx<T>(work: (c: PoolClient) => Promise<T>) {
  const c = await db().connect();
  try {
    await c.query("BEGIN");
    const result = await work(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function seedShop(owner: string) {
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner]);
    for (const p of catalogue)
      await c.query(
        "INSERT INTO shop_inventory(owner,sku,available) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [owner, p.sku, p.stock],
      );
    for (let i = 0; i < 11; i++) {
      const p =
        catalogue[i === 6 || i === 7 ? 3 : i === 5 || i >= 8 ? 0 : i % 4];
      const date = new Date(Date.now() - (i === 4 ? 45 : 5 + i) * 86400000)
        .toISOString()
        .slice(0, 10);
      const number = `LOCAL-${1001 + i}`;
      const order = {
        number,
        customer: [
          "林女士",
          "陈先生",
          "王女士",
          "周先生",
          "李女士",
          "赵女士",
          "吴先生",
          "郑女士",
          "孙先生",
          "何女士",
          "刘先生",
        ][i],
        item: p.name,
        sku: p.sku,
        purchased: 2,
        unitPriceCents: p.priceCents,
        delivered: date,
        ...(i === 8 || i === 9
          ? {
              serviceHistory: {
                source: "预设模拟历史售后记录",
                replacedQuantity: i === 9 ? 2 : 1,
                status: "shipped",
                carrier: "演示快递",
                tracking: `DEMO-HISTORY-${1001 + i}`,
                note: "历史补发已发出；不代表当前申请已处理，也未经真实物流核验",
              },
            }
          : {}),
      };
      await c.query(
        "INSERT INTO shop_orders(id,owner,number,order_data) VALUES($1,$2,$3,$4) ON CONFLICT(owner,number) DO NOTHING",
        [randomUUID(), owner, number, JSON.stringify(order)],
      );
    }
  });
}
export async function shopSnapshot(owner: string) {
  const orders = (
    await db().query(
      `SELECT o.*, COALESCE(i.available,0) AS available,
    COALESCE((SELECT sum(r.quantity) FROM replacements r JOIN cases c ON c.id=r.case_id WHERE c.shop_order_id=o.id),0)::int + COALESCE((o.order_data->'serviceHistory'->>'replacedQuantity')::int,0) AS replaced
    FROM shop_orders o LEFT JOIN shop_inventory i ON i.owner=o.owner AND i.sku=o.order_data->>'sku' WHERE o.owner=$1 ORDER BY o.number`,
      [owner],
    )
  ).rows;
  const requests = (
    await db().query(
      `SELECT a.*,o.number,o.order_data,p.id AS proposal_id,p.status AS proposal_status,p.review_state,p.review_version,p.exchange,
    CASE WHEN a.state IN ('resolved','closed','shipped') THEN a.state
      WHEN p.exchange IS NOT NULL AND p.status='pending' THEN 'review'
      WHEN a.state='waiting_customer' THEN a.state
      WHEN p.status='approved' THEN 'ready_to_ship' WHEN p.status='rejected' THEN 'declined'
      WHEN p.review_state='awaiting_info' THEN 'awaiting_info' WHEN p.status='pending' THEN 'review' ELSE a.state END AS progress,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('kind',e.kind,'note',e.note,'created_at',e.created_at) ORDER BY e.id) FROM aftersales_events e WHERE e.request_id=a.id),'[]') AS history
    FROM aftersales a JOIN shop_orders o ON o.id=a.order_id LEFT JOIN proposals p ON p.case_id=a.case_id WHERE o.owner=$1 ORDER BY a.created_at DESC`,
      [owner],
    )
  ).rows;
  return { orders, requests };
}
export async function receiveRequest(
  owner: string,
  orderId: string,
  quantity: number | null,
  description: string,
  kind = "replacement",
) {
  return tx(async (c) => {
    const o = (
      await c.query(
        "SELECT * FROM shop_orders WHERE id=$1 AND owner=$2 FOR UPDATE",
        [orderId, owner],
      )
    ).rows[0];
    if (!o) throw new DomainError("订单不存在", 404);
    if (
      quantity !== null &&
      (!Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > o.order_data.purchased)
    )
      throw new DomainError("申请数量必须在购买数量范围内");
    if (!description.trim() || description.length > 1000)
      throw new DomainError("请填写 1 至 1000 字的顾客诉求", 400);
    if (
      (
        await c.query(
          "SELECT id FROM aftersales WHERE order_id=$1 AND state NOT IN ('resolved','closed')",
          [orderId],
        )
      ).rowCount
    )
      throw new DomainError("该订单已有处理中申请，请打开原申请");
    const replaced = Number(
      (
        await c.query(
          "SELECT COALESCE(sum(r.quantity),0) AS n FROM replacements r JOIN cases s ON s.id=r.case_id WHERE s.shop_order_id=$1",
          [orderId],
        )
      ).rows[0].n,
    );
    if (
      kind === "replacement" &&
      quantity !== null &&
      quantity +
        replaced +
        (o.order_data.serviceHistory?.replacedQuantity ?? 0) >
        o.order_data.purchased
    )
      throw new DomainError("申请数量加历史补发数量超过购买数量");
    const id = randomUUID();
    await c.query(
      "INSERT INTO aftersales(id,order_id,quantity,description,request_kind) VALUES($1,$2,$3,$4,$5)",
      [id, orderId, quantity, description.trim(), kind],
    );
    await c.query(
      "INSERT INTO aftersales_events(request_id,kind,note) VALUES($1,'received',$2)",
      [id, description.trim()],
    );
    return id;
  });
}
export async function openRequest(owner: string, id: string) {
  return tx(async (c) => {
    const a = (
      await c.query(
        "SELECT a.*,o.order_data FROM aftersales a JOIN shop_orders o ON o.id=a.order_id WHERE a.id=$1 AND o.owner=$2 FOR UPDATE OF a",
        [id, owner],
      )
    ).rows[0];
    if (!a) throw new DomainError("售后申请不存在", 404);
    if (a.case_id) return a.case_id as string;
    if (a.state !== "pending") throw new DomainError("该申请不能创建工单");
    const stock =
      (
        await c.query(
          "SELECT available FROM shop_inventory WHERE owner=$1 AND sku=$2",
          [owner, a.order_data.sku],
        )
      ).rows[0]?.available ?? 0;
    const caseId = randomUUID();
    const report = {
      description: a.description,
      item: a.order_data.item,
      quantity: a.quantity,
      requestKind: a.request_kind,
      source: "老板录入的顾客售后申请，未经照片核验",
    };
    await c.query(
      "INSERT INTO cases(id,owner,scenario,order_data,stock,shop_order_id,customer_report) VALUES($1,$2,'shop',$3,$4,$5,$6)",
      [
        caseId,
        owner,
        JSON.stringify(a.order_data),
        stock,
        a.order_id,
        JSON.stringify(report),
      ],
    );
    await c.query(
      "UPDATE aftersales SET case_id=$2,state='processing' WHERE id=$1",
      [id, caseId],
    );
    await c.query(
      "INSERT INTO events(case_id,kind,detail) VALUES($1,'case_opened',$2)",
      [caseId, JSON.stringify({ requestId: id, report })],
    );
    await c.query(
      "INSERT INTO aftersales_events(request_id,kind,note) VALUES($1,'processing','老板开始处理，已关联唯一工单')",
      [id],
    );
    return caseId;
  });
}
export async function advanceRequest(
  owner: string,
  id: string,
  action: "wait" | "resume" | "ship" | "resolve" | "close",
  note: string,
  carrier?: string,
  tracking?: string,
  confirmedQuantity?: number,
) {
  return tx(async (c) => {
    // Match approval lock order: case first, then application; prevents close/approval races.
    const link = (
      await c.query(
        "SELECT a.case_id FROM aftersales a JOIN shop_orders o ON o.id=a.order_id WHERE a.id=$1 AND o.owner=$2",
        [id, owner],
      )
    ).rows[0];
    if (!link) throw new DomainError("售后申请不存在", 404);
    if (link.case_id)
      await c.query("SELECT id FROM cases WHERE id=$1 FOR UPDATE", [
        link.case_id,
      ]);
    const a = (
      await c.query(
        "SELECT a.*,p.status AS proposal_status FROM aftersales a LEFT JOIN proposals p ON p.case_id=a.case_id WHERE a.id=$1 FOR UPDATE OF a",
        [id],
      )
    ).rows[0];
    if (["resolved", "closed"].includes(a.state))
      throw new DomainError("申请已结束，不能重复操作");
    if (!note.trim() || note.length > 1000)
      throw new DomainError("请填写操作说明", 400);
    let state: string;
    if (action === "ship") {
      if (a.proposal_status !== "approved" || a.state === "shipped")
        throw new DomainError("仅已批准且未发货的方案可登记发货");
      if (!carrier?.trim() || !tracking?.trim())
        throw new DomainError("请填写快递公司和运单号", 400);
      state = "shipped";
      await c.query(
        "UPDATE aftersales SET carrier=$2,tracking=$3,shipped_at=now() WHERE id=$1",
        [id, carrier.trim(), tracking.trim()],
      );
    } else if (action === "resolve") {
      if (a.proposal_status === "pending")
        throw new DomainError("请先批准或拒绝待审方案，再标记已解决");
      if (a.proposal_status === "approved" && a.state !== "shipped")
        throw new DomainError("补发需先登记发货，再确认收货解决");
      if (a.state === "pending") throw new DomainError("请先开始处理申请");
      state = "resolved";
    } else if (action === "close") {
      if (a.proposal_status === "approved" || a.proposal_status === "pending")
        throw new DomainError("请先处理待审方案；已批准补发必须完成发货流程");
      state = "closed";
    } else if (action === "wait") {
      if (a.state !== "processing" || a.proposal_status === "approved")
        throw new DomainError("当前状态不能转为待顾客回复");
      state = "waiting_customer";
    } else {
      if (a.state !== "waiting_customer")
        throw new DomainError("仅待顾客回复申请可以恢复");
      if (a.quantity === null) {
        const purchased = (
          await c.query("SELECT order_data FROM shop_orders WHERE id=$1", [
            a.order_id,
          ])
        ).rows[0].order_data.purchased;
        if (
          !Number.isInteger(confirmedQuantity) ||
          confirmedQuantity! < 1 ||
          confirmedQuantity! > purchased
        )
          throw new DomainError("请填写顾客确认的涉及数量，不能超过购买数量");
        await c.query("UPDATE aftersales SET quantity=$2 WHERE id=$1", [
          id,
          confirmedQuantity,
        ]);
        if (a.case_id)
          await c.query(
            "UPDATE cases SET customer_report=customer_report || jsonb_build_object('quantity',$2::int) WHERE id=$1",
            [a.case_id, confirmedQuantity],
          );
      }
      state = "processing";
      if (a.case_id)
        await c.query(
          "UPDATE cases SET customer_report=customer_report || jsonb_build_object('customerReply',$2::text) WHERE id=$1",
          [a.case_id, note.trim()],
        );
    }
    await c.query(
      "UPDATE aftersales SET state=$2,finished_at=CASE WHEN $2 IN ('resolved','closed') THEN now() ELSE finished_at END WHERE id=$1",
      [id, state],
    );
    await c.query(
      "INSERT INTO aftersales_events(request_id,kind,note) VALUES($1,$2,$3)",
      [id, state, note.trim()],
    );
    if (a.case_id)
      await c.query(
        "INSERT INTO events(case_id,kind,detail) VALUES($1,'shop_progress',$2)",
        [
          a.case_id,
          JSON.stringify({
            state,
            note,
            carrier,
            tracking,
            source: "老板手工登记，非物流接口确认",
          }),
        ],
      );
    return state;
  });
}
