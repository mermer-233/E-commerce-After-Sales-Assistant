import { z } from "zod";
import {
  apiError,
  isReviewer,
  reviewerRole,
  ownerId,
  requireSameOrigin,
} from "@/lib/auth";
import { caseView, DomainError, archiveConversation } from "@/lib/store";
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    requireSameOrigin(request);
    const { id } = await params;
    if (!z.uuid().safeParse(id).success)
      throw new DomainError("Invalid case.", 400);
    await archiveConversation(id, await ownerId());
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success)
      throw new DomainError("Invalid case.", 400);
    const owner = await ownerId();
    return Response.json({
      ...(await caseView(id, owner)),
      reviewer: await isReviewer(owner),
      reviewerRole: await reviewerRole(owner),
    });
  } catch (error) {
    return apiError(error);
  }
}
