export type ReviewerRole = "support" | "manager";
export const REVIEW_POLICY = {
  version: "review-v1",
  managerThresholdCents: 50000,
  supportHours: 24,
  managerHours: 48,
} as const;
export function reviewRoute(unitPriceCents: number, quantity: number) {
  if (
    !Number.isSafeInteger(unitPriceCents) ||
    unitPriceCents < 0 ||
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    !Number.isSafeInteger(unitPriceCents * quantity)
  )
    throw new Error("订单金额无效");
  const amount = unitPriceCents * quantity;
  const role: ReviewerRole =
    amount >= REVIEW_POLICY.managerThresholdCents ? "manager" : "support";
  return {
    amount,
    role,
    hours: role === "manager" ? 48 : 24,
    reason:
      role === "manager"
        ? "补发金额达到 500 元，需主管审核"
        : "普通补发，由客服审核",
  };
}
export function mayReview(actor: ReviewerRole, assigned: ReviewerRole) {
  return actor === "manager" || assigned === "support";
}
