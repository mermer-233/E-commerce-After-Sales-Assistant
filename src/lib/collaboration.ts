import type { PoolClient } from "pg";
import { db } from "./db";
import { DomainError, type Proposal, addEvent } from "./store";
import { mayReview, type ReviewerRole } from "./review-policy";
async function transaction<T>(work: (c: PoolClient) => Promise<T>) {
  const c = await db().connect();
  try {
    await c.query("BEGIN");
    const r = await work(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function information(
  caseId: string,
  owner: string,
  proposalId: string,
  version: number,
  text: string,
  action: "request" | "answer",
  actor: ReviewerRole | null,
) {
  if (!text.trim() || text.length > 2000)
    throw new DomainError("请输入 1 至 2000 字的说明", 400);
  return transaction(async (c) => {
    if (
      !(
        await c.query(
          "SELECT id FROM cases WHERE id=$1 AND owner=$2 FOR UPDATE",
          [caseId, owner],
        )
      ).rowCount
    )
      throw new DomainError("工单不存在", 404);
    const p = (
      await c.query<Proposal>(
        "SELECT * FROM proposals WHERE id=$1 AND case_id=$2 FOR UPDATE",
        [proposalId, caseId],
      )
    ).rows[0];
    if (!p) throw new DomainError("方案不存在", 404);
    if (p.status !== "pending" || p.review_version !== version)
      throw new DomainError("方案状态已变化，请刷新后再操作");
    if (action === "request") {
      if (!actor || !mayReview(actor, p.assigned_role))
        throw new DomainError("需要对应级别的审核身份", 403);
      if (p.review_state !== "review") throw new DomainError("已经在等待材料");
      await c.query(
        "UPDATE proposals SET review_state='awaiting_info',info_question=$2,info_answer=NULL,deadline_at=NULL,remind_at=NULL,reminded_at=NULL,overdue_at=NULL,review_version=review_version+1 WHERE id=$1",
        [proposalId, text.trim()],
      );
    } else {
      if (p.review_state !== "awaiting_info")
        throw new DomainError("当前没有待补充材料");
      const hours = p.assigned_role === "manager" ? 48 : 24;
      await c.query(
        "UPDATE proposals SET review_state='review',info_answer=$2,deadline_at=now()+($3 * interval '1 hour'),remind_at=now()+($3 * interval '30 minutes'),reminded_at=NULL,overdue_at=NULL,review_version=review_version+1 WHERE id=$1",
        [proposalId, text.trim(), hours],
      );
    }
    await addEvent(
      caseId,
      action === "request" ? "review_info_requested" : "review_info_submitted",
      {
        proposalId,
        actor: action === "request" ? actor : "case_operator",
        text: text.trim(),
        version: version + 1,
      },
      c,
    );
  });
}
export async function sweepApprovals() {
  return transaction(async (c) => {
    // Match the lock order used by decisions: case first, proposal second.
    const cases = await c.query(
      "SELECT c.id FROM cases c JOIN proposals p ON p.case_id=c.id WHERE p.status='pending' AND p.review_state='review' AND ((p.deadline_at<=now() AND p.overdue_at IS NULL) OR (p.remind_at<=now() AND p.reminded_at IS NULL)) ORDER BY c.id FOR UPDATE OF c SKIP LOCKED LIMIT 100",
    );
    let count = 0;
    for (const row of cases.rows) {
      const p = (
        await c.query<Proposal & { expired: boolean; reminder_due: boolean }>(
          "SELECT *,deadline_at<=now() AS expired,remind_at<=now() AS reminder_due FROM proposals WHERE case_id=$1 FOR UPDATE",
          [row.id],
        )
      ).rows[0];
      if (!p || p.status !== "pending" || p.review_state !== "review") continue;
      if (p.expired && !p.overdue_at) {
        if (p.assigned_role === "support") {
          await c.query(
            "UPDATE proposals SET assigned_role='manager',route_reason='客服超过 24 小时未处理，升级主管',deadline_at=now()+interval '48 hours',remind_at=now()+interval '24 hours',reminded_at=NULL,overdue_at=NULL,review_version=review_version+1 WHERE id=$1",
            [p.id],
          );
          await addEvent(
            row.id,
            "review_escalated",
            {
              proposalId: p.id,
              from: "support",
              to: "manager",
              reason: "客服审核超时",
            },
            c,
          );
        } else {
          await c.query(
            "UPDATE proposals SET overdue_at=now(),reminded_at=COALESCE(reminded_at,now()) WHERE id=$1",
            [p.id],
          );
          await addEvent(
            row.id,
            "review_manager_overdue",
            {
              proposalId: p.id,
              role: "manager",
              message: "主管审核超时，保留待审，未自动批准或拒绝",
            },
            c,
          );
        }
        count++;
      } else if (p.reminder_due && !p.reminded_at) {
        await c.query("UPDATE proposals SET reminded_at=now() WHERE id=$1", [
          p.id,
        ]);
        await addEvent(
          row.id,
          "review_reminded",
          {
            proposalId: p.id,
            role: p.assigned_role,
            message: "审核即将到期，请及时处理",
          },
          c,
        );
        count++;
      }
    }
    return count;
  });
}
