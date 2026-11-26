import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import {
  readFileSync,
  existsSync,
  cpSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import pg from "pg";
if (process.platform !== "win32")
  throw new Error("此便携启动脚本用于 Windows；其他平台使用 Docker。");
const require = createRequire(import.meta.url);
const embedded = require.resolve("embedded-postgres");
const localRequire = createRequire(embedded);
const binary = localRequire.resolve("@embedded-postgres/windows-x64");
const packageRoot = dirname(dirname(binary));
const version = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8"),
).version;
const root = join(
  tmpdir(),
  "new-custom-pg-" +
    createHash("sha256").update(process.cwd()).digest("hex").slice(0, 12),
);
const native = join(root, "native-" + version),
  data = join(root, "data-" + version);
mkdirSync(root, { recursive: true });
if (!existsSync(native))
  cpSync(join(packageRoot, "native"), native, { recursive: true });
function run(exe, args) {
  const r = spawnSync(join(native, "bin", exe), args, {
    encoding: "utf8",
    windowsHide: true,
    cwd: root,
    stdio: "ignore",
    timeout: 60000,
  });
  if (r.status !== 0)
    throw new Error((r.stderr || r.stdout || "数据库命令失败").trim());
}
if (process.argv.includes("--stop")) {
  run("pg_ctl.exe", ["-D", data, "-m", "fast", "-w", "stop"]);
  console.log("数据库已停止");
  process.exit(0);
}
if (!existsSync(join(data, "PG_VERSION"))) {
  const pw = join(root, "password.txt");
  writeFileSync(pw, "harness");
  try {
    run("initdb.exe", [
      "-D",
      data,
      "-U",
      "harness",
      "--pwfile=" + pw,
      "--locale=C",
      "--encoding=UTF8",
      "-A",
      "scram-sha-256",
    ]);
  } finally {
    unlinkSync(pw);
  }
}
const state = spawnSync(
  join(native, "bin", "pg_ctl.exe"),
  ["-D", data, "status"],
  { windowsHide: true, cwd: root },
);
if (state.status !== 0)
  run("pg_ctl.exe", [
    "-D",
    data,
    "-l",
    join(root, "postgres.log"),
    "-o",
    "-p 55440 -h 127.0.0.1",
    "-w",
    "start",
  ]);
const client = new pg.Client({
  host: "127.0.0.1",
  port: 55440,
  user: "harness",
  password: "harness",
  database: "postgres",
});
await client.connect();
if (
  !(await client.query("SELECT 1 FROM pg_database WHERE datname='harness'"))
    .rowCount
)
  await client.query("CREATE DATABASE harness");
await client.end();
console.log("数据库已启动：127.0.0.1:55440；数据目录 " + data);
