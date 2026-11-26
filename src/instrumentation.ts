export async function register() {
  if (
    process.env.NEXT_RUNTIME !== "nodejs" ||
    process.env.NEXT_PHASE === "phase-production-build"
  )
    return;
  const state = globalThis as typeof globalThis & {
    approvalTimer?: ReturnType<typeof setInterval>;
  };
  if (state.approvalTimer) return;
  const { sweepApprovals } = await import("./lib/collaboration");
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sweepApprovals();
    } catch {
      console.error("审核定时检查失败，请检查数据库迁移与连接");
    } finally {
      running = false;
    }
  };
  state.approvalTimer = setInterval(() => void tick(), 15000);
  state.approvalTimer.unref();
}
