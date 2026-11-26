import { z } from "zod";
import {
  apiError,
  checkReviewerToken,
  grantReviewer,
  ownerId,
  requireSameOrigin,
} from "@/lib/auth";
import { DomainError } from "@/lib/store";
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const input = z
      .object({
        token: z.string().max(512),
        role: z.enum(["support", "manager"]).default("support"),
      })
      .safeParse(await request.json());
    if (
      !input.success ||
      !checkReviewerToken(input.data.token, input.data.role)
    )
      throw new DomainError("Invalid reviewer token.", 403);
    await grantReviewer(await ownerId(), input.data.role);
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
