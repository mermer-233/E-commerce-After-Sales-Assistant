import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
const text = await readFile("evals/multi-agent.json", "utf8");
const dataset = JSON.parse(text) as {
  version: string;
  cases: { id: string; title: string }[];
};
const id = Date.now() + "-multi-agent";
await mkdir(".verification", { recursive: true });
const rawPath = `.verification/${id}.json`;
const run = spawnSync(
  process.execPath,
  [
    "node_modules/vitest/vitest.mjs",
    "run",
    "tests/multi-agent.test.ts",
    "--reporter=default",
    "--reporter=json",
    `--outputFile=${rawPath}`,
  ],
  { stdio: "inherit" },
);
if (run.error) throw run.error;
const raw = JSON.parse(await readFile(rawPath, "utf8")) as {
  testResults: {
    assertionResults: {
      title: string;
      status: string;
      duration?: number;
      failureMessages: string[];
    }[];
  }[];
};
const assertions = raw.testResults.flatMap((r) => r.assertionResults);
const results = dataset.cases.map((c) => {
  const found = assertions.find((a) => a.title === `${c.id} ${c.title}`);
  return {
    ...c,
    passed: found?.status === "passed",
    measured: !!found && found.status !== "pending",
    failures: found?.failureMessages.length
      ? found.failureMessages
      : found?.status === "passed"
        ? []
        : ["测试未通过或未执行"],
    latencyMs: Math.round(found?.duration ?? 0),
    inputTokens: 0,
    outputTokens: 0,
    review: "真实 Agent Loop + 受控模型 + PostgreSQL；不是付费模型质量评测",
    evidence: [
      {
        testFile: "tests/multi-agent.test.ts",
        status: found?.status ?? "missing",
      },
    ],
  };
});
const files = [
  "src/lib/agents/registry.ts",
  "src/lib/agents/harness.ts",
  "src/lib/agents/orchestrator.ts",
  "src/lib/agents/commerce-tools.ts",
  "src/lib/support-tools.ts",
  "src/lib/catalogue.ts",
  "src/lib/store.ts",
  "tests/multi-agent.test.ts",
];
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const report = {
  id,
  createdAt: new Date().toISOString(),
  mode: "确定性多 Agent 回归",
  split: dataset.version,
  model: "受控模型（无付费用量）",
  datasetHash: hash(text),
  sourceHash: hash(
    (await Promise.all(files.map((f) => readFile(f, "utf8")))).join("\n"),
  ),
  passed: results.filter((r) => r.passed).length,
  total: results.length,
  results,
};
await mkdir(".evals/reports", { recursive: true });
await writeFile(`.evals/reports/${id}.json`, JSON.stringify(report, null, 2));
console.log(
  `多 Agent 回归 ${report.passed}/${report.total}；已保存至评测中心。`,
);
process.exitCode = run.status === 0 && report.passed === report.total ? 0 : 1;
