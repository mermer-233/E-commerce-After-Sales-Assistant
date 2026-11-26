import { beforeEach, afterEach, expect, it, vi } from "vitest";
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (key: string) => (jar.has(key) ? { value: jar.get(key) } : undefined),
    set: (key: string, value: string) => jar.set(key, value),
  }),
}));
import {
  checkReviewerToken,
  grantReviewer,
  reviewerRole,
} from "../src/lib/auth";
beforeEach(() => {
  jar.clear();
  vi.stubEnv("OPERATOR_TOKEN", "support-secret-12345678901234567890");
  vi.stubEnv("MANAGER_TOKEN", "manager-secret-12345678901234567890");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it("客服口令不能获得主管身份，两种口令必须独立", () => {
  expect(checkReviewerToken(process.env.OPERATOR_TOKEN!, "support")).toBe(true);
  expect(checkReviewerToken(process.env.OPERATOR_TOKEN!, "manager")).toBe(
    false,
  );
  expect(checkReviewerToken(process.env.MANAGER_TOKEN!, "manager")).toBe(true);
  vi.stubEnv("MANAGER_TOKEN", process.env.OPERATOR_TOKEN!);
  expect(checkReviewerToken(process.env.OPERATOR_TOKEN!, "manager")).toBe(
    false,
  );
});
it("审核身份绑定工单会话，修改角色或签名会被拒绝", async () => {
  await grantReviewer("owner", "support");
  expect(await reviewerRole("owner")).toBe("support");
  expect(await reviewerRole("other")).toBeNull();
  jar.set(
    "newcustom_reviewer",
    jar.get("newcustom_reviewer")!.replace("support:", "manager:"),
  );
  expect(await reviewerRole("owner")).toBeNull();
});
it("审核身份一小时后失效", async () => {
  await grantReviewer("owner", "manager");
  expect(await reviewerRole("owner")).toBe("manager");
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 3600001);
  expect(await reviewerRole("owner")).toBeNull();
});
