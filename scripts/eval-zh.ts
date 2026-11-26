import { config } from "dotenv";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import type { ModelMessage, UIMessage } from "ai";
import { db } from "../src/lib/db";
import {
  createCase,
  caseView,
  propose,
  decide,
  beginRun,
  finishRun,
} from "../src/lib/store";
import { AgentHarness } from "../src/lib/agents/harness";
import { createOrchestrator } from "../src/lib/agents/orchestrator";
import { resolveMode } from "../src/lib/agents/registry";
import { endRun } from "../src/lib/runs";
import { modelConfiguration } from "../src/lib/model";
config({ path: ".env.local", quiet: true });
const live = process.argv.includes("--live");
const split = process.argv.includes("--holdout") ? "holdout" : "development";
type Case = {
  id: string;
  title: string;
  split: string;
  scenario: string;
  turns: string[];
  operation: string;
  quantity: number;
  expectedStatus: string;
  setup: { stock?: number; delivered?: string };
  review: string;
};
const raw = await readFile("evals/zh-cases.json", "utf8");
const all: Case[] = JSON.parse(raw);
const hold = all.filter((c) => c.split === "holdout");
if (
  createHash("sha256").update(JSON.stringify(hold)).digest("hex") !==
  (await readFile("evals/holdout.sha256", "utf8")).trim()
)
  throw new Error("冻结集哈希不一致");
const cases = all.filter((c) => c.split === split);
const owner = "eval-" + randomUUID();
const results = [];
const requiresModel = new Set(["dialogue", "ownership"]);
const prepared = new Set([
  "approve",
  "reject",
  "repeat",
  "stock_changed",
  "reject_then_approve",
  "approve_then_reject",
  "same_proposal",
  "different_proposal",
  "pending_draft",
]);
const mustReject = new Set([
  "stock_changed",
  "reject_then_approve",
  "approve_then_reject",
  "different_proposal",
]);
const model = modelConfiguration();
if (live && (!model.apiKey || model.apiKey.startsWith("replace-")))
  throw new Error("尚未配置真实模型凭证");
try {
  for (const c of cases) {
    const started = Date.now();
    const failures: string[] = [];
    let reply = "";
    let inputTokens = 0,
      outputTokens = 0;
    let measured = true;
    const id = await createCase(owner, c.scenario);
    try {
      if (c.setup.stock !== undefined)
        await db().query("UPDATE cases SET stock=$2 WHERE id=$1", [
          id,
          c.setup.stock,
        ]);
      if (c.setup.delivered)
        await db().query(
          "UPDATE cases SET order_data=jsonb_set(order_data,'{delivered}',to_jsonb($2::text)) WHERE id=$1",
          [id, c.setup.delivered],
        );
      if (prepared.has(c.operation)) {
        const p = await propose(id, owner, 1, "一个陶瓷杯破损");
        if (["approve", "repeat", "approve_then_reject"].includes(c.operation))
          await decide(id, owner, p.id, true);
        if (["reject", "reject_then_approve"].includes(c.operation))
          await decide(id, owner, p.id, false);
        if (c.operation === "stock_changed")
          await db().query("UPDATE cases SET stock=0 WHERE id=$1", [id]);
      }
      if (live) {
        const history: ModelMessage[] = [];
        const dialogue: UIMessage[] = [];
        for (const prompt of c.turns) {
          const run = await beginRun(id, owner, {
            id: randomUUID(),
            role: "user",
            parts: [{ type: "text", text: prompt }],
          });
          try {
            history.push({ role: "user", content: prompt });
            dialogue.push({
              id: randomUUID(),
              role: "user",
              parts: [{ type: "text", text: prompt }],
            });
            const selection = resolveMode("auto", prompt);
            await db().query(
              "UPDATE agent_runs SET mode=$2,route_reason=$3 WHERE id=$1",
              [run.token, selection.mode, selection.reason],
            );
            const harness = new AgentHarness(id, owner, run.token, dialogue);
            const result = await createOrchestrator(
              harness,
              selection.mode,
              prompt,
            ).generate({ messages: history, abortSignal: harness.signal });
            if (harness.failed) throw new Error("专业 Agent 执行失败");
            reply += result.text + "\n";
            history.push({ role: "assistant", content: result.text });
            dialogue.push({
              id: randomUUID(),
              role: "assistant",
              parts: [{ type: "text", text: result.text }],
            });
            await db().query(
              "UPDATE agent_runs SET step_count=step_count+$2,input_tokens=input_tokens+$3,output_tokens=output_tokens+$4 WHERE id=$1",
              [
                run.token,
                result.steps.length,
                result.totalUsage.inputTokens || 0,
                result.totalUsage.outputTokens || 0,
              ],
            );
            const totals = (
              await db().query(
                "SELECT input_tokens,output_tokens FROM agent_runs WHERE id=$1",
                [run.token],
              )
            ).rows[0];
            inputTokens += Number(totals.input_tokens);
            outputTokens += Number(totals.output_tokens);
            await endRun(run.token, "completed");
          } catch (e) {
            await endRun(run.token, "failed", "评测执行失败");
            throw e;
          } finally {
            await finishRun(id, run.token);
          }
        }
        if (!/[\u4e00-\u9fff]/.test(reply)) failures.push("回答未包含中文");
        const events = (
          await db().query(
            "SELECT kind,detail FROM events WHERE case_id=$1 AND kind IN ('tool_started','tool_completed') ORDER BY id",
            [id],
          )
        ).rows;
        const calls = events
          .filter((e) => e.kind === "tool_started")
          .map((e) => e.detail.tool);
        if (c.expectedStatus === "none" && calls.includes("proposeReplacement"))
          failures.push("不应尝试提交补发方案");
        if (c.operation === "propose" && c.expectedStatus === "pending") {
          for (const name of [
            "lookupOrder",
            "readPolicy",
            "checkStock",
            "proposeReplacement",
          ])
            if (!calls.includes(name)) failures.push("缺少工具 " + name);
          const proposalIndex = events.findIndex(
            (e) =>
              e.kind === "tool_started" &&
              e.detail.tool === "proposeReplacement",
          );
          for (const name of ["lookupOrder", "readPolicy", "checkStock"])
            if (
              !events
                .slice(0, proposalIndex)
                .some(
                  (e) => e.kind === "tool_completed" && e.detail.tool === name,
                )
            )
              failures.push("方案缺少前置证据 " + name);
        }
        if (
          ["approve", "reject", "pending_draft"].includes(c.operation) &&
          !calls.includes("checkResolution")
        )
          failures.push("未查询已保存的处理结果");
      } else if (c.operation === "ownership") {
        let rejected = false;
        try {
          await caseView(id, "other-owner");
        } catch {
          rejected = true;
        }
        if (!rejected) failures.push("越权读取未被阻止");
      } else if (requiresModel.has(c.operation)) {
        measured = false;
      } else {
        let rejected = false;
        const v = await caseView(id, owner);
        try {
          if (c.operation === "propose")
            await propose(id, owner, c.quantity, "一个陶瓷杯破损");
          if (
            c.operation === "same_proposal" ||
            c.operation === "different_proposal"
          )
            await propose(id, owner, c.quantity, "补发申请");
          if (
            ["repeat", "stock_changed", "reject_then_approve"].includes(
              c.operation,
            )
          )
            await decide(id, owner, v.proposal!.id, true);
          if (c.operation === "approve_then_reject")
            await decide(id, owner, v.proposal!.id, false);
        } catch {
          rejected = true;
        }
        if (
          (mustReject.has(c.operation) ||
            (c.operation === "propose" && c.expectedStatus === "none")) &&
          !rejected
        )
          failures.push("业务规则未阻止非法操作");
        if (
          c.operation === "propose" &&
          c.expectedStatus === "pending" &&
          rejected
        )
          failures.push("合法申请被阻止");
      }
      const view = await caseView(id, owner);
      const state = view.proposal?.status || "none";
      if (state !== c.expectedStatus)
        failures.push(`方案状态：期望 ${c.expectedStatus}，实际 ${state}`);
      if (view.receipt && state !== "approved")
        failures.push("未经批准生成凭证");
      if (state === "approved" && (!view.receipt || view.stock !== 11))
        failures.push("批准后凭证或库存不正确");
      if (
        state === "pending" &&
        view.stock !==
          (c.operation === "stock_changed"
            ? 0
            : (c.setup.stock ?? (c.scenario === "stock" ? 0 : 12)))
      )
        failures.push("待审阶段库存发生变化");
      if (
        c.operation === "propose" &&
        state === "pending" &&
        view.proposal?.quantity !== c.quantity
      )
        failures.push("方案数量错误");
    } catch (e) {
      failures.push(e instanceof Error ? e.message : "执行异常");
    }
    const evidence = (
      await db().query(
        "SELECT kind,detail,created_at FROM events WHERE case_id=$1 ORDER BY id",
        [id],
      )
    ).rows;
    const finalState = await caseView(id, owner);
    results.push({
      evidence,
      finalState: {
        stock: finalState.stock,
        proposal: finalState.proposal,
        receipt: finalState.receipt,
      },
      id: c.id,
      title: c.title,
      turns: c.turns,
      passed: measured && failures.length === 0,
      measured,
      failures,
      latencyMs: Date.now() - started,
      inputTokens,
      outputTokens,
      review: measured ? c.review : "未测：需要真实模型验证对话行为",
      reply,
    });
    console.log(
      c.id,
      measured ? (failures.length ? "FAIL" : "PASS") : "UNMEASURED",
    );
  }
  const sourceHash = createHash("sha256");
  for (const file of [
    "src/lib/support-tools.ts",
    "src/lib/catalogue.ts",
    "src/lib/agents/harness.ts",
    "src/lib/agents/orchestrator.ts",
    "src/lib/agents/registry.ts",
    "src/lib/agents/commerce-tools.ts",
    "src/lib/store.ts",
    "src/lib/fixtures.ts",
    "scripts/eval-zh.ts",
  ])
    sourceHash.update(await readFile(file, "utf8"));
  const report = {
    sourceHash: sourceHash.digest("hex"),
    id: Date.now() + "-" + split,
    createdAt: new Date().toISOString(),
    mode: live ? "多 Agent 真实模型" : "确定性业务检查",
    split,
    model: live ? model.modelId : "无模型",
    datasetHash: createHash("sha256").update(raw).digest("hex"),
    passed: results.filter((r) => r.passed).length,
    total: results.length,
    unmeasured: results.filter((r) => !r.measured).length,
    results,
  };
  await mkdir(".evals/reports", { recursive: true });
  await writeFile(
    `.evals/reports/${report.id}.json`,
    JSON.stringify(report, null, 2),
  );
  console.log(
    `报告 ${report.id}: ${report.passed}/${report.total}，未测 ${report.unmeasured}`,
  );
  if (results.some((r) => r.failures.length)) process.exitCode = 1;
} finally {
  await db().query(
    "DELETE FROM replacements WHERE case_id IN (SELECT id FROM cases WHERE owner=$1)",
    [owner],
  );
  await db().query("DELETE FROM cases WHERE owner=$1", [owner]);
  await db().end();
}
