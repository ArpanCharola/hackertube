import { seedFromCsv } from "./seed.ts";
import { backfill, pollNew, resolveSources } from "./jobs.ts";
import { deleteOldContent } from "./catalog.ts";

const g = globalThis as unknown as { __htAuto?: boolean };

/**
 * Local development only (and any single long-running server): on boot read the CSVs, resolve handles and fetch
 * recent uploads in the background, then poll public feeds every few minutes behind WebSub, and clean up daily.
 * On Vercel none of this runs: the cron routes do the same work. HT_AUTOSYNC=0 turns it off.
 */
export function startAutoSync() {
  if (g.__htAuto || process.env.HT_AUTOSYNC === "0" || process.env.VERCEL) return;
  g.__htAuto = true;
  const log = (m: string) => console.log(`[hackertube] ${m}`);

  setTimeout(async () => {
    try {
      const s = await seedFromCsv();
      const r = await resolveSources();
      const b = await backfill({ onlyUnpolled: true });
      log(`boot: ${s.youtube.added + s.people.added} new creators, resolved ${r.resolved}, +${b.added} videos, ${s.skipped.length} CSV rows skipped`);
    } catch (e) {
      log(`boot failed: ${(e as Error).message}`);
    }
  }, 500);

  const minutes = Math.max(2, Number(process.env.HT_POLL_MINUTES) || 10);
  setInterval(async () => {
    try {
      const p = await pollNew();
      if (p.added) log(`poll: ${p.added} new upload(s)`);
    } catch (e) {
      log(`poll failed: ${(e as Error).message}`);
    }
  }, minutes * 60_000).unref();

  setInterval(() => void deleteOldContent().catch(() => {}), 24 * 3_600_000).unref();
}
