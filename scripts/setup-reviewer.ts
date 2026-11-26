import { readFile, appendFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
const path = ".env.local";
const text = await readFile(path, "utf8");
if (!/^MANAGER_TOKEN=.+$/m.test(text)) {
  await appendFile(
    path,
    `\nMANAGER_TOKEN=${randomBytes(32).toString("hex")}\n`,
  );
  console.log("主管口令已写入本地配置，未输出其内容。");
} else console.log("主管口令已存在，保留原值。");
