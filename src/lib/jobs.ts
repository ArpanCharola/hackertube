import {
  RETENTION_MS, getMeta, markPolled, resolvedSources, setMeta, setSourceResolved, sourceByChannelId, upsertVideo, knownVideoIds, videosMissingDuration, youtubeSources,
  type YtSource,
} from "./catalog.ts";
import { apiKey, fetchChannelFeed, guessHandles, recentUploadIds, resolveChannel, titleMatchesName, videoDetails, type VideoInfo } from "./youtube.ts";

/** Run fn over items with at most n in flight. */
export async function pool<T>(items: T[], n: number, fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    }),
  );
}

const fromInfo = (v: VideoInfo) => ({ ytId: v.ytId, title: v.title, thumb: v.thumb, publishedAt: v.publishedAt, durationS: v.durationS });

export type ResolveReport = {
  at: number;
  resolved: number;
  /** people listed only by name, matched by trying likely handles with channels.list?forHandle: check these by eye */
  guessed: { name: string; handle: string; title: string }[];
  unresolved: { name: string; handle: string | null }[];
  skipped?: string;
};

const RETRY_AFTER_MS = 7 * 24 * 3_600_000;

/**
 * Turn each handle into a channel id, uploads playlist and avatar with channels.list?forHandle (1 quota unit each).
 * Names without a handle try a few likely handles and are accepted only when the channel's title is the person's name.
 * search.list is never called. A source that failed is not retried for a week.
 */
export async function resolveSources(onProgress?: (done: number, total: number) => void): Promise<ResolveReport> {
  const rep: ResolveReport = { at: Date.now(), resolved: 0, guessed: [], unresolved: [] };
  if (!apiKey()) return { ...rep, skipped: "YOUTUBE_API_KEY not set" };
  const failed = (await getMeta<Record<string, number>>("resolve-failed")) ?? {};
  const todo = (await youtubeSources()).filter((s) => !s.externalId && s.confidence !== "ambiguous" && !(failed[s.sourceId] && Date.now() - failed[s.sourceId] < RETRY_AFTER_MS));
  let done = 0;
  await pool(todo, 5, async (s) => {
    try {
      if (s.handle) {
        const info = await resolveChannel({ handle: s.handle });
        if (!info) throw new Error("no channel");
        if (!(await setSourceResolved(s, info))) throw new Error("no channel (duplicate)");
        rep.resolved++;
      } else {
        let hit = false;
        for (const h of guessHandles(s.name)) {
          const info = await resolveChannel({ handle: h });
          if (info && titleMatchesName(info.name, s.name)) {
            if (!(await setSourceResolved(s, info, { confidence: "guessed-handle" }))) throw new Error("no channel (duplicate)");
            rep.guessed.push({ name: s.name, handle: h, title: info.name });
            rep.resolved++;
            hit = true;
            break;
          }
        }
        if (!hit) throw new Error("no matching handle");
      }
    } catch (e) {
      rep.unresolved.push({ name: s.name, handle: s.handle });
      failed[s.sourceId] = Date.now();
      if (!/no channel|no matching/.test((e as Error).message)) console.error(`resolve ${s.name}:`, (e as Error).message);
    }
    onProgress?.(++done, todo.length);
  });
  await setMeta("resolve-failed", failed);
  await setMeta("resolve-report", rep);
  return rep;
}

/** Pull recent uploads per channel. With a key: playlistItems + videos.list (about 2 units a channel). Without: the public RSS feed. */
export async function backfill(opts: { perChannel?: number; onlyUnpolled?: boolean; onProgress?: (done: number, total: number) => void } = {}) {
  const per = opts.perChannel ?? 15;
  const key = apiKey();
  const todo = (await resolvedSources()).filter((c) => !opts.onlyUnpolled || !c.lastPolledAt);
  let added = 0;
  let failed = 0;
  let done = 0;
  await pool(todo, 4, async (s) => {
    try {
      added += key ? await backfillViaApi(s, per) : await backfillViaRss(s);
      await markPolled(s.sourceId);
    } catch (e) {
      failed++;
      // a channel with no uploads playlist (404) is marked polled so it is not retried on every boot
      if (/ 404/.test((e as Error).message)) await markPolled(s.sourceId);
      console.error(`backfill ${s.name}:`, (e as Error).message.split("\n")[0].slice(0, 90));
    }
    opts.onProgress?.(++done, todo.length);
  });
  const enriched = key ? await enrichDurations() : 0;
  return { mode: key ? "api" : "rss", polled: todo.length - failed, failed, added, enriched };
}

async function backfillViaApi(s: YtSource & { externalId: string }, per: number): Promise<number> {
  const ids = await recentUploadIds(s.uploadsPlaylist ?? "UU" + s.externalId.slice(2), per);
  if (!ids.length) return 0;
  let n = 0;
  for (const v of await videoDetails(ids)) if ((await upsertVideo(s, fromInfo(v), "seed", { live: v.live })).inserted) n++;
  return n;
}

async function backfillViaRss(s: YtSource & { externalId: string }): Promise<number> {
  let n = 0;
  for (const e of await fetchChannelFeed(s.externalId)) {
    if ((await upsertVideo(s, { ytId: e.ytId, title: e.title, thumb: null, publishedAt: e.publishedAt, durationS: null }, "poll")).inserted) n++;
  }
  return n;
}

/**
 * The poll behind /api/cron/poll: read every channel's public RSS feed (no quota), and for videos we have not
 * seen ask videos.list for details in batches of 50 (1 unit a batch). That call is also what marks Shorts.
 */
export async function pollNew() {
  const sources = await resolvedSources();
  const fresh: { s: (typeof sources)[number]; e: Awaited<ReturnType<typeof fetchChannelFeed>>[number] }[] = [];
  let feedErrors = 0;
  await pool(sources, 8, async (s) => {
    try {
      const entries = await fetchChannelFeed(s.externalId);
      const known = await knownVideoIds(entries.map((e) => e.ytId));
      for (const e of entries) if (!known.has(e.ytId) && Date.now() - e.publishedAt < RETENTION_MS) fresh.push({ s, e });
      await markPolled(s.sourceId);
    } catch {
      feedErrors++; // one bad feed must not stop the rest
    }
  });
  const details = new Map<string, VideoInfo>();
  if (apiKey() && fresh.length) {
    try {
      for (const v of await videoDetails(fresh.map((f) => f.e.ytId))) details.set(v.ytId, v);
    } catch (e) {
      console.error("poll details:", (e as Error).message);
    }
  }
  let added = 0;
  for (const { s, e } of fresh) {
    const d = details.get(e.ytId);
    const r = d
      ? await upsertVideo(s, fromInfo(d), "poll", { live: d.live })
      : await upsertVideo(s, { ytId: e.ytId, title: e.title, thumb: null, publishedAt: e.publishedAt, durationS: null }, "poll");
    if (r.inserted) added++;
  }
  return { sources: sources.length, seen: fresh.length, added, feedErrors };
}

/** Videos that arrived without a duration (RSS, or a push before the API answered) get theirs here. */
export async function enrichDurations(): Promise<number> {
  if (!apiKey()) return 0;
  const missing = await videosMissingDuration(100);
  if (!missing.length) return 0;
  let n = 0;
  for (const v of await videoDetails(missing)) {
    const s = await sourceByChannelId(v.channelYtId);
    if (!s) continue;
    await upsertVideo(s, fromInfo(v), "poll", { live: v.live });
    n++;
  }
  return n;
}

/** Resolve one source right now (a creator a user just added) and pull its recent uploads. Returns false when the channel was not found. */
export async function resolveAndBackfill(creatorId: number): Promise<boolean> {
  if (!apiKey()) return false;
  const src = (await youtubeSources()).find((s) => s.creatorId === creatorId);
  if (!src) return false;
  let s = src;
  if (!s.externalId) {
    const info = await resolveChannel(s.handle ? { handle: s.handle } : { ytId: null });
    if (!info || !(await setSourceResolved(s, info))) return false;
    s = (await youtubeSources()).find((x) => x.sourceId === src.sourceId)!;
  }
  if (!s.externalId) return false;
  const r = s as YtSource & { externalId: string };
  await backfillViaApi(r, 15);
  await enrichDurations();
  await markPolled(r.sourceId);
  return true;
}
