import { z } from "zod";
import { apiError, ownerId, requireSameOrigin, reviewerRole } from "@/lib/auth";
import { DomainError, propose } from "@/lib/store";

// Manual fallback for the owner; drafting is not approval or payment.
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const owner = await ownerId();
    if ((await reviewerRole(owner)) !== "manager")
      throw new DomainError("请先解锁老板审核身份", 403);
    const input = z
      .object({
        caseId: z.uuid(),
        sku: z.string().max(40),
        quantity: z.number().int().min(1).max(10),
        payer: z.enum(["merchant", "customer"]),
        reason: z.string().trim().min(1).max(500),
      })
      .safeParse(await request.json());
    if (!input.success)
      throw new DomainError("请填写换款商品、数量、差价承担方及说明", 400);
    const d = input.data;
    return Response.json(
      await propose(d.caseId, owner, d.quantity, d.reason, undefined, {
        sku: d.sku,
        payer: d.payer,
      }),
    );
  } catch (e) {
    return apiError(e);
  }
}
