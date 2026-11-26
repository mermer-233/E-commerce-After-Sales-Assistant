import { z } from "zod";
import { apiError, reviewerRole, ownerId, requireSameOrigin } from "@/lib/auth";
import { decide, DomainError } from "@/lib/store";
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const owner = await ownerId();
    const role = await reviewerRole(owner);
    if (!role)
      throw new DomainError(
        "Only an authenticated human reviewer can decide proposals.",
        403,
      );
    const input = z
      .object({
        caseId: z.uuid(),
        proposalId: z.uuid(),
        approved: z.boolean(),
        version: z.number().int().positive(),
        confirmation: z
          .object({
            customerConsented: z.boolean(),
            paymentReceived: z.boolean(),
            note: z.string().trim().min(1).max(1000),
          })
          .optional(),
      })
      .safeParse(await request.json());
    if (!input.success) throw new DomainError("Invalid decision.", 400);
    return Response.json({
      receipt: await decide(
        input.data.caseId,
        owner,
        input.data.proposalId,
        input.data.approved,
        role,
        input.data.version,
        input.data.confirmation,
      ),
    });
  } catch (error) {
    return apiError(error);
  }
}
