import { z } from "zod";
import { ownerId, reviewerRole, requireSameOrigin, apiError } from "@/lib/auth";
import { information } from "@/lib/collaboration";
import { DomainError } from "@/lib/store";
export async function POST(req: Request) {
  try {
    requireSameOrigin(req);
    const owner = await ownerId();
    const data = z
      .object({
        caseId: z.uuid(),
        proposalId: z.uuid(),
        version: z.number().int().positive(),
        text: z.string().trim().min(1).max(2000),
        action: z.enum(["request", "answer"]),
      })
      .safeParse(await req.json());
    if (!data.success) throw new DomainError("补充材料请求格式错误", 400);
    const d = data.data;
    await information(
      d.caseId,
      owner,
      d.proposalId,
      d.version,
      d.text,
      d.action,
      await reviewerRole(owner),
    );
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
