import { apiError, ownerId } from "@/lib/auth";
import { db } from "@/lib/db";
import { DomainError } from "@/lib/store";
import { recoverRuns } from "@/lib/runs";
import { z } from "zod";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success)
      throw new DomainError("运行编号无效", 400);
    const owner = await ownerId();
    await recoverRuns(owner);
    const run = (
      await db().query(
        "SELECT r.* FROM agent_runs r JOIN cases c ON c.id=r.case_id WHERE r.id=$1 AND c.owner=$2",
        [id, owner],
      )
    ).rows[0];
    if (!run) throw new DomainError("记录不存在", 404);
    const after = new URL(request.url).searchParams.get("after") || "0";
    if (!/^\d{1,15}$/.test(after)) throw new DomainError("游标无效", 400);
    const events = (
      await db().query(
        "SELECT id,kind,detail,created_at FROM events WHERE run_id=$1 AND id>$2 ORDER BY id LIMIT 1000",
        [id, after],
      )
    ).rows;
    return Response.json({ ...run, events });
  } catch (e) {
    return apiError(e);
  }
}
