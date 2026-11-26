import { apiError, ownerId } from "@/lib/auth";
import { listRuns } from "@/lib/runs";
import { z } from "zod";
import { DomainError } from "@/lib/store";
export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("caseId") || undefined;
    if (id && !z.uuid().safeParse(id).success)
      throw new DomainError("工单编号无效", 400);
    return Response.json(await listRuns(await ownerId(), id));
  } catch (e) {
    return apiError(e);
  }
}
