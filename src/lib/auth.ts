import { zhError } from "./zh";
import { cookies } from "next/headers";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { DomainError } from "./store";

export async function ownerId(create = false) {
  const jar = await cookies();
  const existing = jar.get("newcustom_session")?.value;
  if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing;
  if (!create) throw new DomainError("Start a demo case first.", 401);
  const owner = randomBytes(32).toString("hex");
  jar.set("newcustom_session", owner, {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    maxAge: 604800,
  });
  return owner;
}
export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  // Next.js can normalize Request.url to an internal hostname. Use the incoming Host.
  const host = request.headers.get("host");
  if (
    !origin ||
    new URL(origin).host !== host ||
    new URL(origin).protocol !== new URL(request.url).protocol
  )
    throw new DomainError("A same-origin request is required.", 403);
}
export function checkOperatorToken(token: string) {
  const expected = process.env.OPERATOR_TOKEN;
  if (!expected || expected.length < 24 || token.length > 512) return false;
  return timingSafeEqual(
    createHash("sha256").update(token).digest(),
    createHash("sha256").update(expected).digest(),
  );
}
export type ReviewerRole = "support" | "manager";
function roleSecret(role: ReviewerRole) {
  return role === "manager"
    ? process.env.MANAGER_TOKEN
    : process.env.OPERATOR_TOKEN;
}
export function checkReviewerToken(token: string, role: ReviewerRole) {
  const secret = roleSecret(role);
  if (!secret || secret.length < 24 || token.length > 512) return false;
  if (role === "manager" && secret === process.env.OPERATOR_TOKEN) return false;
  return timingSafeEqual(
    createHash("sha256").update(token).digest(),
    createHash("sha256").update(secret).digest(),
  );
}
function signature(owner: string, role: ReviewerRole, expires: string) {
  return createHmac("sha256", roleSecret(role)!)
    .update(`${owner}:${role}:${expires}`)
    .digest("hex");
}
export async function reviewerRole(
  owner: string,
): Promise<ReviewerRole | null> {
  const value = (await cookies()).get("newcustom_reviewer")?.value || "";
  const [role, expires, sig] = value.split(":");
  if (
    (role !== "support" && role !== "manager") ||
    !/^\d{13}$/.test(expires || "") ||
    Number(expires) <= Date.now() ||
    !roleSecret(role) ||
    !/^[a-f0-9]{64}$/.test(sig || "")
  )
    return null;
  if (role === "manager" && roleSecret(role) === process.env.OPERATOR_TOKEN)
    return null;
  return timingSafeEqual(
    Buffer.from(sig, "hex"),
    Buffer.from(signature(owner, role, expires), "hex"),
  )
    ? role
    : null;
}
export async function isReviewer(owner: string) {
  return (await reviewerRole(owner)) !== null;
}
export async function grantReviewer(
  owner: string,
  role: ReviewerRole = "support",
) {
  const expires = String(Date.now() + 3600000);
  (await cookies()).set(
    "newcustom_reviewer",
    `${role}:${expires}:${signature(owner, role, expires)}`,
    { httpOnly: true, sameSite: "strict", path: "/", maxAge: 3600 },
  );
}
export function apiError(error: unknown) {
  if (error instanceof SyntaxError)
    return Response.json({ error: "Invalid JSON request." }, { status: 400 });
  if (error instanceof DomainError)
    return Response.json(
      { error: zhError(error.message) },
      { status: error.status },
    );
  console.error(
    "Application request failed:",
    error instanceof Error ? error.name : "UnknownError",
  );
  return Response.json(
    {
      error: "请求失败，请检查 PostgreSQL 是否启动并完成数据库迁移。",
    },
    { status: 500 },
  );
}
