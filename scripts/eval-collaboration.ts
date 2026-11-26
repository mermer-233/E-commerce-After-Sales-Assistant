import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
const datasetText = await readFile("evals/collaboration.json", "utf8");
const dataset = JSON.parse(datasetText) as {
  version: string;
  cases: { id: string; title: string; file: string }[];
};
const id = Date.now() + "-collaboration";
await mkdir(".verification", { recursive: true });
const rawPath = `.verification/${id}.json`;
const run = spawnSync(
  process.execPath,
  [
    "node_modules/vitest/vitest.mjs",
    "run",
    "tests/collaboration.test.ts",
    "tests/reviewer-auth.test.ts",
    "--reporter=default",
    "--reporter=json",
    `--outputFile=${rawPath}`,
  ],
  { stdio: "inherit" },
);
if (run.error) throw run.error;
type Assertion = {
  title: string;
  status: string;
  duration?: number;
  failureMessages: string[];
};
const raw = JSON.parse(await readFile(rawPath, "utf8")) as {
  testResults: { name: string; assertionResults: Assertion[] }[];
};
const results = dataset.cases.map((c) => {
  const test = raw.testResults
    .find((f) => f.name.replaceAll("\\", "/").endsWith("/tests/" + c.file))
    ?.assertionResults.find((t) => t.title === c.title);
  return {
    id: c.id,
    title: c.title,
    passed: test?.status === "passed",
    measured: !!test && test.status !== "pending",
    failures: test
      ? test.failureMessages.length
        ? test.failureMessages
        : test.status === "passed"
          ? []
          : [`测试状态：${test.status}`]
      : ["未执行对应测试"],
    latencyMs: Math.round(test?.duration || 0),
    inputTokens: 0,
    outputTokens: 0,
    review: "真实数据库/权限回归；未调用模型，不代表模型质量",
    evidence: [
      {
        testFile: c.file,
        testName: c.title,
        status: test?.status || "missing",
      },
    ],
  };
});
const sourceFiles = [
  "src/lib/collaboration.ts",
  "src/lib/review-policy.ts",
  "src/lib/store.ts",
  "src/lib/auth.ts",
  "tests/collaboration.test.ts",
  "tests/reviewer-auth.test.ts",
];
const sourceHash = createHash("sha256")
  .update(
    (await Promise.all(sourceFiles.map((f) => readFile(f, "utf8")))).join("\n"),
  )
  .digest("hex");
const report = {
  id,
  mode: "确定性协作回归",
  split: dataset.version,
  createdAt: new Date().toISOString(),
  model: "未调用模型",
  datasetHash: createHash("sha256").update(datasetText).digest("hex"),
  sourceHash,
  passed: results.filter((x) => x.passed).length,
  total: results.length,
  results,
};
await mkdir(".evals/reports", { recursive: true });
await writeFile(
  `.evals/reports/${id}.json`,
  JSON.stringify(report, null, 2) + "\n",
);
console.log(`协作回归 ${report.passed}/${report.total}；已保存至评测中心。`);
process.exitCode = run.status === 0 && report.passed === report.total ? 0 : 1;
