import { reviewRoute, mayReview, type ReviewerRole } from "./review-policy";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { UIMessage } from "ai";
import { db } from "./db";
import { fixture, POLICY, caseReport, type Order } from "./fixtures";
import { catalogue } from "./catalogue";

export type Exchange = {
  sku: string;
  name: string;
  unitPriceCents: number;
  differenceCents: number;
  payer: "merchant" | "customer";
};
export type ExchangeConfirmation = {
  customerConsented: boolean;
  paymentReceived: boolean;
  note: string;
};

export class DomainError extends Error {
  constructor(
    message: string,
    public status = 409,
  ) {
    super(message);
  }
}
export type CaseRecord = {
  shop_order_id?: string | null;
  customer_report?: {
    description: string;
    item: string | null;
    quantity: number | null;
    customerReply?: string;
    requestKind?: string;
  } | null;
  id: string;
  owner: string;
  scenario: string;
  order_data: Order;
  stock: number;
  messages: UIMessage[];
  run_token: string | null;
  run_until: Date | null;
  created_at: Date;
};
export type Proposal = {
  exchange: Exchange | null;
  assigned_role: ReviewerRole;
  review_state: "review" | "awaiting_info";
  review_version: number;
  amount_cents: number;
  route_reason: string;
  deadline_at: Date | null;
  remind_at: Date | null;
  reminded_at: Date | null;
  overdue_at: Date | null;
  info_question: string | null;
  info_answer: string | null;
  id: string;
  case_id: string;
  quantity: number;
  reason: string;
  policy_version: string;
  status: "pending" | "approved" | "rejected";
  created_at: Date;
  decided_at: Date | null;
};
export type Receipt = {
  id: string;
  quantity: number;
  created_at: Date;
  fulfilled_sku?: string;
  settlement?: unknown;
};

export async function addEvent(
  caseId: string,
  kind: string,
  detail: unknown,
  client: Pick<PoolClient, "query"> = db(),
) {
  await client.query(
    "INSERT INTO events(case_id,kind,detail) VALUES($1,$2,$3)",
    [caseId, kind, JSON.stringify(detail)],
  );
}
export async function createCase(owner: string, scenario: string) {
  const { order, stock } = fixture(scenario);
  const id = randomUUID();
  await db().query(
    "INSERT INTO cases(id,owner,scenario,order_data,stock) VALUES($1,$2,$3,$4,$5)",
    [id, owner, scenario, JSON.stringify(order), stock],
  );
  await addEvent(id, "case_opened", { scenario });
  return id;
}
export async function getCase(id: string, owner: string) {
  const { rows } = await db().query<CaseRecord>(
    "SELECT * FROM cases WHERE id=$1 AND owner=$2",
    [id, owner],
  );
  if (!rows[0]) throw new DomainError("Case not found.", 404);
  if (rows[0].shop_order_id) {
    const inventory = await db().query(
      "SELECT available FROM shop_inventory WHERE owner=$1 AND sku=$2",
      [owner, rows[0].order_data.sku],
    );
    rows[0].stock = inventory.rows[0]?.available ?? 0;
  }
  return rows[0];
}
export async function archiveConversation(id: string, owner: string) {
  return transaction(async (client) => {
    const row = (
      await client.query<CaseRecord>(
        "SELECT * FROM cases WHERE id=$1 AND owner=$2 FOR UPDATE",
        [id, owner],
      )
    ).rows[0];
    if (!row) throw new DomainError("Case not found.", 404);
    if (row.run_token && row.run_until && row.run_until > new Date())
      throw new DomainError("助手正在处理这份工单，请等待完成后再删除会话。");
    await client.query(
      "UPDATE cases SET archived_at=COALESCE(archived_at,now()) WHERE id=$1",
      [id],
    );
  });
}
export async function caseView(id: string, owner: string) {
  const record = await getCase(id, owner);
  const [proposals, receipts, events] = await Promise.all([
    db().query<Proposal>("SELECT * FROM proposals WHERE case_id=$1", [id]),
    db().query<Receipt>(
      "SELECT id,quantity,created_at,fulfilled_sku,settlement FROM replacements WHERE case_id=$1",
      [id],
    ),
    db().query(
      "SELECT id,kind,detail,created_at FROM events WHERE case_id=$1 ORDER BY id",
      [id],
    ),
  ]);
  return {
    id: record.id,
    shopOrderId: record.shop_order_id,
    historicalReplaced: record.shop_order_id
      ? Number(
          (
            await db().query(
              "SELECT COALESCE(sum(r.quantity),0) AS n FROM replacements r JOIN cases c ON c.id=r.case_id WHERE c.shop_order_id=$1",
              [record.shop_order_id],
            )
          ).rows[0].n,
        ) + (record.order_data.serviceHistory?.replacedQuantity ?? 0)
      : 0,
    customerReport: record.customer_report ?? caseReport(record.scenario),
    policy: {
      ...POLICY,
      exchange:
        "店铺允许同价或更高价的目录内换款补发。差价可由老板承担或顾客承担。必须老板核实顾客同意及需要时已收款；不要求退回破损杯。暂不支持低价换款退差价和真实支付。",
      referenceDate: record.shop_order_id
        ? new Date().toISOString().slice(0, 10)
        : POLICY.referenceDate,
    },
    aftersales: record.shop_order_id
      ? ((
          await db().query(
            "SELECT id,state,request_kind,carrier,tracking,shipped_at,finished_at FROM aftersales WHERE case_id=$1",
            [id],
          )
        ).rows[0] ?? null)
      : null,
    scenario: record.scenario,
    order: record.order_data,
    stock: record.stock,
    messages: record.messages,
    running:
      !!record.run_token && !!record.run_until && record.run_until > new Date(),
    proposal: proposals.rows[0] ?? null,
    receipt: receipts.rows[0] ?? null,
    events: events.rows,
  };
}
function checkEligibility(record: CaseRecord, quantity: number) {
  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > record.order_data.purchased
  )
    throw new DomainError("Quantity exceeds the eligible purchased quantity.");
  const age =
    (Date.parse(
      record.shop_order_id
        ? new Date().toISOString().slice(0, 10)
        : POLICY.referenceDate,
    ) -
      Date.parse(record.order_data.delivered)) /
    86_400_000;
  if (age < 0 || age > POLICY.windowDays)
    throw new DomainError(
      "This order is outside the 30-day damage replacement window.",
    );
  if (record.stock < quantity)
    throw new DomainError(
      "Insufficient replacement stock. No replacement has been created.",
    );
}
async function checkShop(
  client: PoolClient,
  record: CaseRecord,
  quantity: number,
  targetSku = record.order_data.sku,
  allowWaiting = false,
) {
  if (!record.shop_order_id) return;
  await client.query("SELECT id FROM shop_orders WHERE id=$1 FOR UPDATE", [
    record.shop_order_id,
  ]);
  const a = (
    await client.query("SELECT * FROM aftersales WHERE case_id=$1 FOR UPDATE", [
      record.id,
    ])
  ).rows[0];
  if (
    !a ||
    (a.state !== "processing" &&
      !(allowWaiting && a.state === "waiting_customer"))
  )
    throw new DomainError("售后申请不在处理中，请先恢复处理");
  if (a.request_kind === "status" || a.request_kind === "consultation")
    throw new DomainError("本申请仅查询或咨询，不创建补发方案");
  if (a.quantity === null)
    throw new DomainError("缺少顾客确认的数量，请先等待顾客回复并补充数量");
  if (quantity > a.quantity)
    throw new DomainError("补发数量不能超过售后申请数量");
  const inventory = (
    await client.query(
      "SELECT available FROM shop_inventory WHERE owner=$1 AND sku=$2 FOR UPDATE",
      [record.owner, targetSku],
    )
  ).rows[0];
  record.stock = inventory?.available ?? 0;
  const n = Number(
    (
      await client.query(
        "SELECT COALESCE(sum(r.quantity),0) AS n FROM replacements r JOIN cases c ON c.id=r.case_id WHERE c.shop_order_id=$1",
        [record.shop_order_id],
      )
    ).rows[0].n,
  );
  if (
    n + (record.order_data.serviceHistory?.replacedQuantity ?? 0) + quantity >
    record.order_data.purchased
  )
    throw new DomainError("历史补发与本次数量之和超过购买数量");
}
async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function propose(
  caseId: string,
  owner: string,
  quantity: number,
  reason: string,
  runToken?: string,
  alternative?: { sku: string; payer: "merchant" | "customer" },
) {
  if (!reason.trim() || reason.length > 500)
    throw new DomainError("A short damage description is required.", 400);
  return transaction(async (client) => {
    const { rows } = await client.query<CaseRecord>(
      "SELECT * FROM cases WHERE id=$1 AND owner=$2 FOR UPDATE",
      [caseId, owner],
    );
    const record = rows[0];
    if (!record) throw new DomainError("Case not found.", 404);
    let exchange: Exchange | null = null;
    if (alternative) {
      if (!record.shop_order_id)
        throw new DomainError("换款仅支持店铺售后申请");
      if (!["merchant", "customer"].includes(alternative.payer))
        throw new DomainError("请选择差价承担方", 400);
      const product = catalogue.find((p) => p.sku === alternative.sku);
      if (!product || product.sku === record.order_data.sku)
        throw new DomainError("请选择目录中的其他商品", 400);
      const differenceCents =
        (product.priceCents - record.order_data.unitPriceCents) * quantity;
      if (differenceCents < 0)
        throw new DomainError("当前换款不支持退差价，请选择同价或更高价商品");
      exchange = {
        sku: product.sku,
        name: product.name,
        unitPriceCents: product.priceCents,
        differenceCents,
        payer: alternative.payer,
      };
    }
    if (
      runToken &&
      (record.run_token !== runToken ||
        !record.run_until ||
        record.run_until <= new Date())
    )
      throw new DomainError("This agent run is no longer active.");
    const existing = await client.query<Proposal>(
      "SELECT * FROM proposals WHERE case_id=$1",
      [caseId],
    );
    if (existing.rows[0]) {
      if (
        existing.rows[0].quantity !== quantity ||
        (existing.rows[0].exchange?.sku ?? null) !== (exchange?.sku ?? null) ||
        (existing.rows[0].exchange?.payer ?? null) !== (exchange?.payer ?? null)
      )
        throw new DomainError(
          "This case already has a different saved proposal. Start a new demo case to change it.",
        );
      return existing.rows[0];
    }
    await checkShop(client, record, quantity, exchange?.sku, !!exchange);
    checkEligibility(record, quantity);
    const route = reviewRoute(
      exchange?.unitPriceCents ?? record.order_data.unitPriceCents ?? 9900,
      quantity,
    );
    if (record.shop_order_id) {
      route.role = "manager";
      route.reason = "店铺售后，由老板确认";
      route.hours = 48;
    }
    const result = await client.query<Proposal>(
      "INSERT INTO proposals(id,case_id,quantity,reason,policy_version,assigned_role,amount_cents,route_reason,deadline_at,remind_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+($9 * interval '1 hour'),now()+($9 * interval '30 minutes')) RETURNING *",
      [
        randomUUID(),
        caseId,
        quantity,
        reason,
        POLICY.version,
        route.role,
        route.amount,
        route.reason,
        route.hours,
      ],
    );
    if (exchange) {
      await client.query("UPDATE proposals SET exchange=$2 WHERE id=$1", [
        result.rows[0].id,
        JSON.stringify(exchange),
      ]);
      result.rows[0].exchange = exchange;
    }
    await client.query(
      "INSERT INTO events(case_id,kind,detail) VALUES($1,$2,$3)",
      [
        caseId,
        "proposal_saved",
        JSON.stringify({
          proposalId: result.rows[0].id,
          quantity,
          status: "pending",
          role: route.role,
          amountCents: route.amount,
          reason: route.reason,
          exchange,
        }),
      ],
    );
    return result.rows[0];
  });
}
export async function decide(
  caseId: string,
  owner: string,
  proposalId: string,
  approved: boolean,
  actor: ReviewerRole = "support",
  expectedVersion?: number,
  confirmation?: ExchangeConfirmation,
) {
  return transaction(async (client) => {
    const record = (
      await client.query<CaseRecord>(
        "SELECT * FROM cases WHERE id=$1 AND owner=$2 FOR UPDATE",
        [caseId, owner],
      )
    ).rows[0];
    if (!record) throw new DomainError("Case not found.", 404);
    const proposal = (
      await client.query<Proposal>(
        "SELECT * FROM proposals WHERE id=$1 AND case_id=$2 FOR UPDATE",
        [proposalId, caseId],
      )
    ).rows[0];
    if (!proposal) throw new DomainError("Proposal not found.", 404);
    if (!mayReview(actor, proposal.assigned_role))
      throw new DomainError("该方案需要主管审核", 403);
    if (proposal.status === "approved") {
      if (!approved)
        throw new DomainError("An approved replacement cannot be rejected.");
      return (
        await client.query<Receipt>(
          "SELECT id,quantity,created_at,fulfilled_sku,settlement FROM replacements WHERE proposal_id=$1",
          [proposalId],
        )
      ).rows[0];
    }
    if (proposal.status === "rejected") {
      if (approved)
        throw new DomainError(
          "A rejected proposal cannot be approved. Start a new demo case.",
        );
      return null;
    }
    if (
      expectedVersion !== undefined &&
      proposal.review_version !== expectedVersion
    )
      throw new DomainError("方案状态已变化，请刷新后再操作");
    if (proposal.review_state === "awaiting_info")
      throw new DomainError("等待补充材料，暂不能批准或拒绝");
    let receipt: Receipt | null = null;
    if (approved) {
      if (proposal.exchange) {
        if (
          !confirmation?.customerConsented ||
          !confirmation.note.trim() ||
          confirmation.note.length > 1000
        )
          throw new DomainError("请确认顾客同意换款，并记录确认依据");
        if (
          proposal.exchange.payer === "customer" &&
          proposal.exchange.differenceCents > 0 &&
          !confirmation.paymentReceived
        )
          throw new DomainError(
            "顾客承担差价时，必须先由老板确认已收款；同意付款不等于已付款",
          );
        await client.query(
          "UPDATE aftersales SET state='processing' WHERE case_id=$1 AND state='waiting_customer'",
          [caseId],
        );
      }
      if (proposal.policy_version !== POLICY.version)
        throw new DomainError(
          "The policy changed. This proposal needs review.",
        );
      await checkShop(
        client,
        record,
        proposal.quantity,
        proposal.exchange?.sku,
      );
      checkEligibility(record, proposal.quantity);
      if (record.shop_order_id) {
        await client.query(
          "UPDATE shop_inventory SET available=available-$3 WHERE owner=$1 AND sku=$2",
          [
            owner,
            proposal.exchange?.sku ?? record.order_data.sku,
            proposal.quantity,
          ],
        );
        await client.query(
          "INSERT INTO shop_stock_movements(owner,sku,case_id,quantity) VALUES($1,$2,$3,$4)",
          [
            owner,
            proposal.exchange?.sku ?? record.order_data.sku,
            caseId,
            -proposal.quantity,
          ],
        );
      }
      if (!proposal.exchange)
        await client.query("UPDATE cases SET stock=stock-$2 WHERE id=$1", [
          caseId,
          proposal.quantity,
        ]);
      receipt = (
        await client.query<Receipt>(
          "INSERT INTO replacements(id,proposal_id,case_id,quantity) VALUES($1,$2,$3,$4) RETURNING id,quantity,created_at",
          [randomUUID(), proposalId, caseId, proposal.quantity],
        )
      ).rows[0];
      const settlement = proposal.exchange
        ? {
            ...proposal.exchange,
            customerConsented: true,
            paymentStatus:
              proposal.exchange.payer === "customer" &&
              proposal.exchange.differenceCents > 0
                ? "manually_received"
                : "not_required",
            note: confirmation!.note,
            source: "老板人工确认，未对接真实支付",
          }
        : null;
      await client.query(
        "UPDATE replacements SET fulfilled_sku=$2,settlement=$3 WHERE id=$1",
        [
          receipt!.id,
          proposal.exchange?.sku ?? record.order_data.sku,
          JSON.stringify(settlement),
        ],
      );
      receipt!.fulfilled_sku = proposal.exchange?.sku ?? record.order_data.sku;
      receipt!.settlement = settlement;
    }
    await client.query(
      "UPDATE proposals SET status=$2,decided_at=now(),review_version=review_version+1,deadline_at=NULL,remind_at=NULL WHERE id=$1",
      [proposalId, approved ? "approved" : "rejected"],
    );
    if (record.shop_order_id)
      await client.query(
        "INSERT INTO aftersales_events(request_id,kind,note) SELECT id,$2,$3 FROM aftersales WHERE case_id=$1",
        [
          caseId,
          approved ? "approved" : "rejected",
          approved
            ? proposal.exchange
              ? `老板批准换款补发：${proposal.exchange.name} × ${proposal.quantity}；差价 ${(proposal.exchange.differenceCents / 100).toFixed(2)} 元，${proposal.exchange.payer === "merchant" ? "老板承担" : "老板已人工确认顾客付款"}。已扣减替代商品库存，等待登记发货。`
              : "老板批准补发，已扣减共享可用库存，等待人工登记发货"
            : "老板拒绝本方案，待联系顾客或关闭申请",
        ],
      );
    await client.query(
      "INSERT INTO events(case_id,kind,detail) VALUES($1,$2,$3)",
      [
        caseId,
        approved ? "human_approved" : "human_rejected",
        JSON.stringify({ proposalId, receipt, actor }),
      ],
    );
    return receipt;
  });
}
export async function beginRun(id: string, owner: string, message: UIMessage) {
  const token = randomUUID();
  return transaction(async (client) => {
    const { rows } = await client.query<CaseRecord>(
      `UPDATE cases SET run_token=$3,run_until=now()+interval '2 minutes',messages=messages || $4::jsonb WHERE id=$1 AND owner=$2 AND (run_token IS NULL OR run_until<now()) AND NOT messages @> $5::jsonb RETURNING *`,
      [
        id,
        owner,
        token,
        JSON.stringify([message]),
        JSON.stringify([{ id: message.id }]),
      ],
    );
    if (!rows[0])
      throw new DomainError(
        "This message was already accepted or the case is busy. Reload the case before retrying.",
      );
    await client.query("INSERT INTO agent_runs(id,case_id) VALUES($1,$2)", [
      token,
      id,
    ]);
    await client.query(
      "INSERT INTO events(case_id,run_id,kind,detail) VALUES($1,$2,'run_started','{}')",
      [id, token],
    );
    return { token, record: rows[0] };
  });
}
export async function renewRunLease(id: string, token: string) {
  await db().query(
    "UPDATE cases SET run_until=now()+interval '2 minutes' WHERE id=$1 AND run_token=$2",
    [id, token],
  );
}
export async function finishRun(
  id: string,
  token: string,
  messages?: UIMessage[],
) {
  if (messages)
    await db().query(
      "UPDATE cases SET messages=$3,run_token=NULL,run_until=NULL WHERE id=$1 AND run_token=$2",
      [id, token, JSON.stringify(messages)],
    );
  else
    await db().query(
      "UPDATE cases SET run_token=NULL,run_until=NULL WHERE id=$1 AND run_token=$2",
      [id, token],
    );
}
