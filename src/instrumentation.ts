export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { startAutoSync } = await import("./lib/autosync.ts");
  startAutoSync();
}
