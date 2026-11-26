import { AsyncLocalStorage } from "node:async_hooks";
import { db } from "./db";
import { getCase } from "./store";
export const runContext = new AsyncLocalStorage<string>();
export async function eventForRun(
  caseId: string,
  runId: string,
  kind: string,
  detail: unknown,
) {
  await db().query(
    "INSERT INTO events(case_id,run_id,kind,detail) VALUES($1,$2,$3,$4)",
    [caseId, runId, kind, JSON.stringify(detail)],
  );
}
export async function endRun(
  runId: string,
  status: "completed" | "failed" | "interrupted",
  error?: string,
) {
  const result = await db().query(
    "UPDATE agent_runs SET status=$2,error=$3,finished_at=now() WHERE id=$1 AND status='running' RETURNING case_id",
    [runId, status, error || null],
  );
  if (result.rows[0])
    await eventForRun(result.rows[0].case_id, runId, "run_" + status, {
      error: error || null,
    });
}
export async function recoverRuns(owner: string) {
  // Only expired leases can be recovered; a live request may still be persisting.
  const stale = await db().query(
    "SELECT r.id FROM agent_runs r JOIN cases c ON c.id=r.case_id WHERE c.owner=$1 AND r.status='running' AND r.started_at < now()-interval '2 minutes' AND (c.run_token IS DISTINCT FROM r.id OR c.run_until <= now())",
    [owner],
  );
  for (const row of stale.rows)
    await endRun(
      row.id,
      "interrupted",
      "执行中断；已保存的业务状态保留，请重新发起请求。",
    );
}
export async function listRuns(owner: string, caseId?: string) {
  if (caseId) await getCase(caseId, owner);
  await recoverRuns(owner);
  return (
    await db().query(
      "SELECT r.*,c.order_data->>'number' AS order_number,c.scenario FROM agent_runs r JOIN cases c ON c.id=r.case_id WHERE c.owner=$1 AND ($2::uuid IS NULL OR c.id=$2) ORDER BY r.started_at DESC LIMIT 100",
      [owner, caseId || null],
    )
  ).rows;
}
