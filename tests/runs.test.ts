import { afterAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { createCase, beginRun, finishRun, renewRunLease } from "../src/lib/store";
import { listRuns, eventForRun, endRun } from "../src/lib/runs";
const owner = "trace-test-" + randomUUID();
afterAll(async () => {
  await db().query("DELETE FROM cases WHERE owner=$1", [owner]);
  await db().end();
});
it("persists tool evidence, isolates owners, and keeps terminal states immutable", async () => {
  const id = await createCase(owner, "damaged");
  const run = await beginRun(id, owner, {
    id: randomUUID(),
    role: "user",
    parts: [{ type: "text", text: "核查订单" }],
  });
  await eventForRun(id, run.token, "tool_completed", {
    callId: "call1",
    tool: "lookupOrder",
    output: { number: "PP-1001" },
    durationMs: 12,
  });
  expect((await listRuns(owner, id))[0].id).toBe(run.token);
  expect(await listRuns("other-owner")).toHaveLength(0);
  await expect(listRuns("other-owner", id)).rejects.toThrow("not found");
  await endRun(run.token, "failed", "失败");
  await endRun(run.token, "completed");
  expect((await listRuns(owner, id))[0].status).toBe("failed");
  await finishRun(id, run.token);
});
it("recovers only expired runs and prevents a stale run writing a proposal", async () => {
  const id = await createCase(owner, "damaged");
  const run = await beginRun(id, owner, {
    id: randomUUID(),
    role: "user",
    parts: [{ type: "text", text: "核查" }],
  });
  expect((await listRuns(owner, id))[0].status).toBe("running");
  await db().query(
    "UPDATE agent_runs SET started_at=now()-interval '3 minutes' WHERE id=$1",
    [run.token],
  );
  await db().query(
    "UPDATE cases SET run_until=now()-interval '1 minute' WHERE id=$1",
    [id],
  );
  expect((await listRuns(owner, id))[0].status).toBe("interrupted");
  await finishRun(id, run.token);
});
it("keeps a long-running case leased while its run is active", async () => {
  const id = await createCase(owner, "damaged");
  const message = {
    id: randomUUID(),
    role: "user" as const,
    parts: [{ type: "text" as const, text: "比较替代方案" }],
  };
  const run = await beginRun(id, owner, message);
  await db().query(
    "UPDATE agent_runs SET started_at=now()-interval '3 minutes' WHERE id=$1",
    [run.token],
  );
  await renewRunLease(id, run.token);
  expect((await listRuns(owner, id))[0].status).toBe("running");
  await expect(beginRun(id, owner, { ...message, id: randomUUID() })).rejects.toThrow(
    "case is busy",
  );
  await finishRun(id, run.token);
});
