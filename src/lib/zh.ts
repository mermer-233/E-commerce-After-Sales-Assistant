import { agentLabels, agentNames } from "./agents/registry";

export function toolCallLabel(name: string, input: unknown): string {
  if (name === "callSpecialist") {
    const agent =
      input && typeof input === "object" && "agent" in input
        ? input.agent
        : undefined;
    const known = agentNames.find((name) => name === agent);
    return known ? `调用${agentLabels[known]} Agent` : "正在识别专业 Agent";
  }
  if (name === "runWorkflow")
    return "补发核查：库存履约 Agent → 订单管理 Agent";
  if (name === "runGroupChat")
    return "替代方案会商：库存履约 Agent → 商品发现 Agent";
  return tools[name] || "工具调用";
}

export const tools: Record<string, string> = {
  proposeExchange: "提交换款方案",
  callSpecialist: "调用专业 Agent",
  runWorkflow: "执行补发核查流程",
  runGroupChat: "执行替代方案会商",
  searchAlternatives: "搜索替代商品",
  compareProducts: "比较商品",
  planFulfillment: "核查仓库与配送",
  getRestockSchedule: "查询演示补货计划",
  getFulfillmentStatus: "查询模拟履约状态",
  lookupOrder: "核查订单",
  readPolicy: "读取售后政策",
  checkStock: "查询可用库存",
  proposeReplacement: "提交补发方案",
  checkResolution: "核对处理结果",
  suggestReplies: "生成后续建议",
};
export const statuses: Record<string, string> = {
  running: "处理中",
  completed: "已完成",
  failed: "失败",
  interrupted: "已中断",
  pending: "待人工审核",
  approved: "已批准",
  rejected: "已拒绝",
};
export function zhError(s: string) {
  const pairs: [string, string][] = [
    ["Case not found.", "工单不存在"],
    ["Invalid reviewer token.", "审核口令不正确"],
    ["Start a demo case first.", "请先新建工单"],
    [
      "Only an authenticated human reviewer can decide proposals.",
      "请先解锁人工审核身份",
    ],
    [
      "Add the selected provider key to .env.local to run the agent.",
      "尚未配置模型密钥，请在本地 .env.local 中配置后重启服务",
    ],
    [
      "The request failed. Check that PostgreSQL is running and migrations have completed.",
      "请求失败，请检查 PostgreSQL 是否启动并完成迁移",
    ],
    [
      "This message was already accepted or the case is busy. Reload the case before retrying.",
      "消息已提交或工单正在处理中，请刷新后重试",
    ],
    [
      "Insufficient replacement stock. No replacement has been created.",
      "补发库存不足，未创建补发记录",
    ],
    [
      "Quantity exceeds the eligible purchased quantity.",
      "数量超出可补发的购买数量",
    ],
    [
      "This order is outside the 30-day damage replacement window.",
      "订单已超过 30 天破损补发期限",
    ],
  ];
  return pairs.find((p) => p[0] === s)?.[1] || s;
}
