import { readdir, readFile } from "node:fs/promises";
import { apiError, ownerId, isReviewer } from "@/lib/auth";
import { DomainError } from "@/lib/store";
export async function GET() {
  try {
    const owner = await ownerId();
    if (!(await isReviewer(owner)))
      throw new DomainError("请先解锁审核身份再查看评测报告", 403);
    let names: string[] = [];
    try {
      names = await readdir(".evals/reports");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    const reports = [];
    for (const n of names
      .filter((n) => /^[\w-]+\.json$/.test(n))
      .sort()
      .reverse()
      .slice(0, 30)) {
      reports.push(JSON.parse(await readFile(`.evals/reports/${n}`, "utf8")));
    }
    return Response.json(reports);
  } catch (e) {
    return apiError(e);
  }
}
