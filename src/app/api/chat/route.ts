import {
  createAgentUIStream,
  createUIMessageStream,
  createUIMessageStreamResponse,
  type UIMessage,
  type ToolSet,
  type UIMessageChunk,
} from "ai";
import { endRun, eventForRun } from "@/lib/runs";
import { db } from "@/lib/db";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { apiError, ownerId, requireSameOrigin } from "@/lib/auth";
import { AgentHarness } from "@/lib/agents/harness";
import { createOrchestrator } from "@/lib/agents/orchestrator";
import { resolveMode } from "@/lib/agents/registry";
import { modelConfiguration } from "@/lib/model";
import {
  beginRun,
  renewRunLease,
  DomainError,
  finishRun,
  getCase,
  caseView,
} from "@/lib/store";

export const runtime = "nodejs";
const inputSchema = z.object({
  id: z.uuid(),
  mode: z.enum(["auto", "tool", "workflow", "group-chat"]).default("auto"),
  messages: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        role: z.string(),
        parts: z.array(z.unknown()),
      }),
    )
    .min(1)
    .max(80),
});
export async function POST(request: Request) {
  let run: { id: string; token: string } | undefined;
  let leaseTimer: ReturnType<typeof setInterval> | undefined;
  let streamFailed = false;
  try {
    requireSameOrigin(request);
    const { apiKey } = modelConfiguration();
    if (!apiKey || apiKey.startsWith("replace-"))
      throw new DomainError(
        "Add the selected provider key to .env.local to run the agent.",
        503,
      );
    const raw = await request.text();
    if (raw.length > 100_000)
      throw new DomainError("Message payload is too large.", 413);
    const input = inputSchema.safeParse(JSON.parse(raw));
    if (!input.success) throw new DomainError("Invalid chat request.", 400);
    const { id, messages } = input.data;
    const latest = messages.at(-1)!;
    if (latest.role !== "user")
      throw new DomainError("Only new user messages are accepted.", 400);
    const parts = z
      .array(z.object({ type: z.literal("text"), text: z.string().max(2000) }))
      .min(1)
      .max(1)
      .safeParse(latest.parts);
    if (!parts.success || !parts.data[0].text.trim())
      throw new DomainError(
        "Send one text message of up to 2,000 characters.",
        400,
      );
    const owner = await ownerId();
    const record = await getCase(id, owner);
    if (record.messages.length >= 40)
      throw new DomainError(
        "This demo case has reached its conversation limit. Start a new case.",
      );
    // Ignore all client-supplied history and role/approval claims. Persisted history is authoritative.
    const message: UIMessage = {
      id: latest.id,
      role: "user",
      parts: parts.data,
    };
    const started = await beginRun(id, owner, message);
    run = { id, token: started.token };
    const token = started.token;
    leaseTimer = setInterval(() => {
      void renewRunLease(id, token).catch(() => {
        // A later database operation will report a persistent connection error.
      });
    }, 30_000);
    leaseTimer.unref?.();
    const routingText =
      record.shop_order_id &&
      !["status", "consultation"].includes(
        record.customer_report?.requestKind ?? "",
      ) &&
      parts.data[0].text === "请核查这份售后申请，并提出合适的处理方案。"
        ? `${parts.data[0].text}\n${record.customer_report?.description ?? ""}`
        : parts.data[0].text;
    const selection = resolveMode(input.data.mode, routingText);
    await db().query(
      "UPDATE agent_runs SET mode=$2,route_reason=$3 WHERE id=$1",
      [token, selection.mode, selection.reason],
    );
    await eventForRun(id, token, "orchestration_selected", selection);
    const harness = new AgentHarness(id, owner, token, started.record.messages);
    const agent = createOrchestrator(
      harness,
      selection.mode,
      parts.data[0].text,
    );
    const stream = createUIMessageStream<UIMessage>({
      originalMessages: started.record.messages,
      generateId: randomUUID,
      execute: async ({ writer }) => {
        let hasText = false;
        let begun = false;
        const reports: { agent: string; text: string }[] = [];
        try {
          const modelStream = await createAgentUIStream<never, ToolSet>({
            agent,
            // Different modes expose different tools. Rehydrate conversational text,
            // not old tool protocols, while keeping the full persisted evidence.
            uiMessages: started.record.messages
              .map((m) => ({
                ...m,
                parts: m.parts.filter((p) => p.type === "text"),
              }))
              .filter((m) => m.parts.length > 0),
            generateMessageId: randomUUID,
            abortSignal: harness.signal,
            sendReasoning: false,
            onStepEnd: async ({ usage, toolCalls, finishReason }) => {
              await eventForRun(id, token, "agent_step", {
                agent: "orchestrator",
                finishReason,
                inputTokens: usage.inputTokens,
                outputTokens: usage.outputTokens,
                tools: toolCalls.map((t) => t.toolName),
              });
              await db().query(
                "UPDATE agent_runs SET step_count=step_count+1,input_tokens=input_tokens+$2,output_tokens=output_tokens+$3 WHERE id=$1",
                [token, usage.inputTokens || 0, usage.outputTokens || 0],
              );
            },
            onError: () => {
              streamFailed = true;
              return "本轮模型未能完成回复";
            },
          });
          for await (const chunk of modelStream) {
            if (chunk.type === "start") begun = true;
            if (chunk.type === "text-delta" && chunk.delta.trim())
              hasText = true;
            if (chunk.type === "error" || chunk.type === "abort") {
              streamFailed = true;
              continue;
            }
            if (chunk.type === "finish") continue;
            if (chunk.type === "tool-output-available") {
              const output = chunk.output as {
                reports?: { agent: string; text: string }[];
                agent?: string;
                text?: string;
              } | null;
              const values = Array.isArray(output?.reports)
                ? output.reports
                : output?.agent && output?.text
                  ? [output]
                  : [];
              for (const report of values)
                if (
                  typeof report.agent === "string" &&
                  typeof report.text === "string"
                )
                  reports.push({ agent: report.agent, text: report.text });
            }
            writer.write(chunk as UIMessageChunk);
          }
        } catch {
          streamFailed = true;
        }
        if (!hasText && reports.length === 0) streamFailed = true;
        if (!begun) writer.write({ type: "start", messageId: randomUUID() });
        if (!hasText || streamFailed || harness.failed) {
          const current = await caseView(id, owner);
          const failed = streamFailed || harness.failed;
          const state = current.aftersales?.state;
          const next =
            state === "resolved" || state === "closed"
              ? "申请已结束，可查看申请记录，无需重复处理。"
              : state === "shipped"
                ? "已登记发货，请在申请详情确认收货结果。"
                : current.proposal?.status === "approved"
                  ? "方案已批准，请在申请详情登记发货；批准不代表已经发货。"
                  : current.proposal?.status === "pending"
                    ? "已有待审方案。请点击“查看并确认方案”，核对后由老板确认；不要重复提交。"
                    : "本轮没有保存待审方案。可查看下方专家结果；若已确定替代款，点击“选择替代商品并生成方案”，在老板确认页选择商品和差价承担方。";
          const reportText = reports
            .map(
              (r) =>
                "### " +
                (r.agent === "inventory-fulfillment"
                  ? "库存履约"
                  : r.agent === "product-discovery"
                    ? "商品发现"
                    : "订单管理") +
                "专家已返回的结果\n" +
                r.text.slice(0, 3500),
            )
            .join("\n\n");
          const reply =
            (failed
              ? "本轮未完整完成（模型请求失败或达到时限），不要把部分结果当作完整核查结论。"
              : "专家已返回结果，但编排助手未生成最终文字。以下由系统展示已保存状态和专家报告。") +
            "\n\n**你现在要做：**" +
            next +
            (reportText
              ? "\n\n" + reportText
              : "\n\n本轮没有可展示的完整专家报告。你也可以稍后缩小问题重试。");
          const textId = randomUUID();
          writer.write({ type: "text-start", id: textId });
          writer.write({ type: "text-delta", id: textId, delta: reply });
          writer.write({ type: "text-end", id: textId });
          await eventForRun(id, token, "reply_fallback", {
            reason: failed ? "incomplete_run" : "missing_summary",
            reports: reports.length,
          });
        }
        writer.write({
          type: "finish",
          finishReason: streamFailed || harness.failed ? "error" : "stop",
        });
      },
      onFinish: async ({ messages: finished }) => {
        if (leaseTimer) clearInterval(leaseTimer);
        const originalIds = new Set(started.record.messages.map((m) => m.id));
        await finishRun(id, token, [
          ...started.record.messages,
          ...finished.filter((m) => !originalIds.has(m.id)),
        ]);
        await endRun(
          token,
          streamFailed || harness.failed ? "failed" : "completed",
          harness.failed
            ? "部分专家失败，请查看执行记录后重试。"
            : streamFailed
              ? "模型未完成有效回复，已展示失败说明。"
              : undefined,
        );
      },
      onError: () => {
        streamFailed = true;
        return "回复保存失败，请刷新查看运行记录。";
      },
    });
    return createUIMessageStreamResponse({
      stream,
      headers: { "X-Run-Id": token, "X-Orchestration-Mode": selection.mode },
      consumeSseStream: async ({ stream }) => {
        const reader = stream.getReader();
        try {
          while (!(await reader.read()).done) {
            /* Finish persistence even when the browser disconnects. */
          }
        } finally {
          if (leaseTimer) clearInterval(leaseTimer);
          reader.releaseLock();
          await finishRun(id, token);
          await endRun(
            token,
            streamFailed ? "failed" : "interrupted",
            streamFailed
              ? "模型请求失败或超时"
              : "执行未正常结束；业务记录已保留。",
          );
        }
      },
    });
  } catch (error) {
    if (leaseTimer) clearInterval(leaseTimer);
    if (run) {
      await endRun(run.token, "failed", "请求未能完成");
      await finishRun(run.id, run.token);
    }
    return apiError(error);
  }
}
