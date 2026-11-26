import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const cases = JSON.parse(await readFile("evals/zh-cases.json", "utf8"));
if (
  cases.length !== 40 ||
  new Set(cases.map((c: { id: string }) => c.id)).size !== 40
)
  throw new Error("需要40个唯一场景");
const hold = cases.filter((c: { split: string }) => c.split === "holdout");
if (hold.length !== 10) throw new Error("冻结验收集应有10个场景");
const hash = createHash("sha256").update(JSON.stringify(hold)).digest("hex");
if (hash !== (await readFile("evals/holdout.sha256", "utf8")).trim())
  throw new Error("冻结验收集已发生变化");
console.log("40个场景：30开发 + 10冻结验收，哈希校验通过");
