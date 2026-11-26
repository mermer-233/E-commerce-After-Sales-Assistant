// Shared metadata is safe to import in the browser; implementations remain server-only.
export const agentNames = [
  "order-management",
  "inventory-fulfillment",
  "product-discovery",
] as const;
export type AgentName = (typeof agentNames)[number];
export const agentLabels: Record<AgentName | "orchestrator", string> = {
  orchestrator: "售后编排",
  "order-management": "订单管理",
  "inventory-fulfillment": "库存履约",
  "product-discovery": "商品发现",
};
export const modes = ["tool", "workflow", "group-chat"] as const;
export type Mode = (typeof modes)[number];
export type ModeRequest = Mode | "auto";
export const modeLabels: Record<ModeRequest, string> = {
  auto: "自动选择",
  tool: "按需调用专家",
  workflow: "补发核查流程",
  "group-chat": "替代方案会商（只读）",
};
export function resolveMode(
  requested: ModeRequest,
  text: string,
): { mode: Mode; reason: string } {
  if (requested !== "auto") return { mode: requested, reason: "用户选择" };
  if (/选定|选好了|就选|选择.*杯|换成|老板承担|顾客承担|商家承担/.test(text))
    return {
      mode: "tool",
      reason: "已进入商品选择或差价安排，交由订单专家拟定换款方案",
    };
  if (/会商|讨论|权衡|比较.*方案|替代方案|比较.*替代|替代.*比较/.test(text))
    return { mode: "group-chat", reason: "包含方案比较诉求，进入只读会商" };
  if (/补发/.test(text) && /申请|提交|办理|核查.*方案|提出.*方案/.test(text))
    return {
      mode: "workflow",
      reason: "包含补发处理诉求，先核查履约，再处理订单",
    };
  return { mode: "tool", reason: "按问题调用专业能力" };
}
