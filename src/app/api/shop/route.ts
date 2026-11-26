import { z } from "zod";
import { ownerId, requireSameOrigin, reviewerRole, apiError } from "@/lib/auth";
import { DomainError } from "@/lib/store";
import { db } from "@/lib/db";
import {
  seedShop,
  shopSnapshot,
  receiveRequest,
  receiveSampleRequest,
  openRequest,
  advanceRequest,
} from "@/lib/shop";
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("seed") }),
  z.object({ action: z.literal("receive-sample"), orderId: z.uuid() }),
  z.object({
    action: z.literal("receive"),
    orderId: z.uuid(),
    quantity: z.number().int().min(1).max(10),
    description: z.string().trim().min(1).max(1000),
  }),
  z.object({ action: z.literal("open"), id: z.uuid() }),
  z.object({
    action: z.enum(["wait", "resume", "ship", "resolve", "close"]),
    id: z.uuid(),
    note: z.string().trim().min(1).max(1000),
    carrier: z.string().trim().max(80).optional(),
    tracking: z.string().trim().max(80).optional(),
    confirmedQuantity: z.number().int().min(1).max(10).optional(),
  }),
]);
export async function GET() {
  try {
    return Response.json(await shopSnapshot(await ownerId()));
  } catch (e) {
    if (e instanceof DomainError && e.status === 401)
      return Response.json({ orders: [], requests: [] });
    return apiError(e);
  }
}
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const parsed = input.safeParse(await request.json());
    if (!parsed.success)
      throw new DomainError("请检查填写的订单、数量和说明", 400);
    const d = parsed.data,
      owner = await ownerId(d.action === "seed");
    if (d.action === "seed") {
      await seedShop(owner);
      return Response.json({ ok: true });
    }
    if (d.action === "receive")
      return Response.json({
        id: await receiveRequest(owner, d.orderId, d.quantity, d.description),
      });
    if (d.action === "receive-sample")
      return Response.json({
        id: await receiveSampleRequest(owner, d.orderId),
      });
    if (d.action === "open") {
      const caseId = await openRequest(owner, d.id);
      await db().query(
        "UPDATE cases SET archived_at=NULL WHERE id=$1 AND owner=$2",
        [caseId, owner],
      );
      return Response.json({ caseId });
    }
    if ((await reviewerRole(owner)) !== "manager")
      throw new DomainError("请先在老板确认页面用主管口令解锁老板权限", 403);
    return Response.json({
      state: await advanceRequest(
        owner,
        d.id,
        d.action,
        d.note,
        d.carrier,
        d.tracking,
        d.confirmedQuantity,
      ),
    });
  } catch (e) {
    return apiError(e);
  }
}
