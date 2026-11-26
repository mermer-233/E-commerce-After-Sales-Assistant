import { z } from "zod";
import { apiError, ownerId, requireSameOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { createCase, DomainError } from "@/lib/store";
const bodySchema = z.object({
  scenario: z.enum(["damaged", "missing", "expired", "stock", "premium"]),
});
export async function GET(request: Request) {
  try {
    const owner = await ownerId();
    return Response.json(
      (
        await db().query(
          "SELECT id,scenario,created_at FROM cases WHERE owner=$1 AND ($2 OR archived_at IS NULL) ORDER BY created_at DESC LIMIT 100",
          [
            owner,
            new URL(request.url).searchParams.get("includeArchived") === "1",
          ],
        )
      ).rows,
    );
  } catch (error) {
    if (error instanceof DomainError && error.status === 401)
      return Response.json([]);
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const input = bodySchema.safeParse(await request.json());
    if (!input.success)
      throw new DomainError("Choose a valid demo scenario.", 400);
    const owner = await ownerId(true);
    return Response.json({ id: await createCase(owner, input.data.scenario) });
  } catch (error) {
    return apiError(error);
  }
}
