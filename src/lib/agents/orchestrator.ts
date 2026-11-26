import { ToolLoopAgent, isStepCount, tool, type ToolSet } from "ai";
import { z } from "zod";
import { supportModel } from "../model";
import { AgentHarness, reasoningOptions, safetyInstructions } from "./harness";
import { agentNames, type Mode, type AgentName } from "./registry";

// Agent-as-tool routing and ordered round-table adapted from the upstream Python patterns.
// Workflow ordering is application-owned; specialist reports cannot skip a node.
export async function runWorkflow(harness: AgentHarness, task: string) {
  const inventory = await harness.run("inventory-fulfillment", task, [], true);
  const order = await harness.run("order-management", task, [inventory]);
  return {
    mode: "workflow",
    reports: [inventory, order],
    state: await harness.context(),
  };
}
export async function runGroupChat(harness: AgentHarness, task: string) {
  const transcript: Awaited<ReturnType<AgentHarness["run"]>>[] = [];
  for (const name of [
    "inventory-fulfillment",
    "product-discovery",
  ] as AgentName[]) {
    transcript.push(await harness.run(name, task, transcript, true));
  }
  return {
    mode: "group-chat",
    reports: transcript,
    limitation:
      "只读专家会商。本轮只比较，不创建方案；选定替代商品及差价承担方后切换按需调用，由订单专家保存换款待审方案。",
  };
}
export function createOrchestrator(
  harness: AgentHarness,
  mode: Mode,
  userText: string,
) {
  let pipelineUsed = false;
  const allTools = harness.instrument(
    {
      callSpecialist: tool({
        description:
          "调用售后专业 Agent：order-management 管订单、政策、同款或换款待审方案及结果；inventory-fulfillment 管仓库/补货/配送；product-discovery 管替代商品搜索比较。不得通过任务描述虚构客户事实。",
        inputSchema: z.object({
          agent: z.enum(agentNames),
          task: z.string().min(1).max(800),
        }),
        execute: async ({ agent, task }) => harness.run(agent, task),
      }),
      runWorkflow: tool({
        description:
          "执行固定补发流程：库存履约核查 → 订单政策核查及按需保存待审方案。使用原始用户诉求，不接受重写事实。",
        inputSchema: z.object({}),
        execute: async () => {
          if (pipelineUsed) throw new Error("流程只能执行一次");
          pipelineUsed = true;
          return runWorkflow(harness, userText);
        },
      }),
      runGroupChat: tool({
        description:
          "执行只读圆桌：库存专家先说明供给约束，商品专家阅读前者报告后比较替代商品，最后由编排者总结选择与分歧。",
        inputSchema: z.object({}),
        execute: async () => {
          if (pipelineUsed) throw new Error("会商只能执行一次");
          pipelineUsed = true;
          return runGroupChat(harness, userText);
        },
      }),
      suggestReplies: tool({
        description: "给出不包含虚构事实或审批命令的下一步问题。",
        inputSchema: z.object({
          replies: z.array(z.string().min(1).max(120)).max(3),
        }),
        execute: async ({ replies }) => ({ replies: [...new Set(replies)] }),
      }),
    },
    "orchestrator",
    harness.runId,
  );
  // Limit the actual execution surface as well as the model-visible schemas.
  const tools: ToolSet =
    mode === "tool"
      ? {
          callSpecialist: allTools.callSpecialist,
          suggestReplies: allTools.suggestReplies,
        }
      : mode === "workflow"
        ? {
            runWorkflow: allTools.runWorkflow,
            suggestReplies: allTools.suggestReplies,
          }
        : {
            runGroupChat: allTools.runGroupChat,
            suggestReplies: allTools.suggestReplies,
          };
  const pipeline = mode === "workflow" ? "runWorkflow" : "runGroupChat";
  return new ToolLoopAgent({
    model: supportModel(harness.modelName),
    providerOptions: reasoningOptions,
    instructions: `${safetyInstructions}\n你是售后编排 Agent，管理订单、库存履约、商品发现三个专家。按需路由，不要让所有专家回答每个问题。
你不能直接操作业务数据。查询或处理业务须调用专家并根据报告回答；专家失败时说明失败，不能补造结果。
模式=${mode}。tool 模式根据问题选择专家：物流/补货给库存，替代/材质/预算给商品，政策/补发/审批状态/客户草稿给订单。跨领域可先后调用。
workflow 和 group-chat 的固定流程由代码执行一次，之后仅总结结果和调用 suggestReplies。
区分专家意见和数据库事实。会商仅比较，由用户选择商品与差价承担方；选定后在 tool 模式委派订单专家保存换款待审方案，或引导点击“选择替代商品并生成方案”。老板在确认页核实顾客同意及需要时已收款，再批准扣减替代商品库存。不要再说只能线下换款。模型不得批准或声称真实收款、发货，也不要求寄回破损杯。
面向店铺老板回复时，先用一句话说清处理结果，再写“你现在要做”：给出一个具体点击操作或需要向顾客确认的问题。已保存待审方案时明确让老板点击“查看并确认方案”，不要让老板继续发消息表示同意。尚未保存方案时明确说明原因。不要向老板堆砌 SKU、政策版本、工具名称或内部编排术语。核查依据最多三条，避免重复工具报告。必须先给出面向老板的文字结论；suggestReplies 仅在有需要时提供，不能替代文字回复。`,
    tools,
    stopWhen: isStepCount(7),
    maxRetries: 1,
    maxOutputTokens: 2200,
    prepareCall: async (settings) => ({
      ...settings,
      instructions:
        settings.instructions +
        "\n已保存业务上下文：" +
        JSON.stringify(await harness.context()),
    }),
    prepareStep: async ({ stepNumber }) => {
      harness.claimStep();
      if (stepNumber >= 6) return { toolChoice: "none" as const };
      if (mode === "tool")
        return { activeTools: ["callSpecialist", "suggestReplies"] };
      if (stepNumber === 0)
        return {
          activeTools: [pipeline],
          toolChoice: { type: "tool" as const, toolName: pipeline },
        };
      return { activeTools: ["suggestReplies"] };
    },
  });
}
