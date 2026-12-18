import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { LANES } from "./lanes.ts";
import { formatFor } from "./youtube.ts";

const { lane, creator, creatorSource, contentItem, websubSubscription, meta } = schema;

/** Videos older than this are not ingested and are deleted by the daily cleanup. */
export const RETENTION_DAYS = 30;
export const RETENTION_MS = RETENTION_DAYS * 24 * 3_600_000;

export async function getMeta<T>(key: string): Promise<T | null> {
  const d = await db();
  const r = (await d.select().from(meta).where(eq(meta.key, key)).limit(1))[0];
  return r ? (JSON.parse(r.value) as T) : null;
}
export async function setMeta(key: string, value: unknown) {
  const d = await db();
  const v = JSON.stringify(value);
  await d.insert(meta).values({ key, value: v }).onConflictDoUpdate({ target: meta.key, set: { value: v } });
}

export async function ensureLanes() {
  const d = await db();
  for (const [i, l] of LANES.entries()) {
    await d.insert(lane).values({ id: l.id, label: l.label, sort: i }).onConflictDoUpdate({ target: lane.id, set: { label: l.label, sort: i } });
  }
}

export type CreatorInput = { key: string; name: string; kind: "channel" | "person"; laneId: string | null; popular: boolean; rank: number };

/** Insert or refresh a creator by key. A CSV re-run never duplicates. */
export async function upsertCreator(c: CreatorInput): Promise<{ id: number; created: boolean }> {
  const d = await db();
  const hit = (await d.select({ id: creator.id }).from(creator).where(eq(creator.key, c.key)).limit(1))[0];
  if (hit) {
    await d.update(creator).set({ name: c.name, kind: c.kind, laneId: c.laneId, popular: c.popular, rank: c.rank }).where(eq(creator.id, hit.id));
    if (c.laneId) await d.update(contentItem).set({ laneId: c.laneId }).where(eq(contentItem.creatorId, hit.id));
    return { id: hit.id, created: false };
  }
  const r = await d.insert(creator).values(c).returning({ id: creator.id });
  return { id: r[0].id, created: true };
}

export type SourceInput = {
  creatorId: number;
  platform: "youtube" | "instagram";
  handle: string | null;
  externalId: string | null;
  file: string;
  line: number;
  category: string | null;
  confidence: string | null;
};

export async function upsertSource(s: SourceInput): Promise<void> {
  const d = await db();
  const existing = (
    await d
      .select({ id: creatorSource.id })
      .from(creatorSource)
      .where(and(eq(creatorSource.creatorId, s.creatorId), eq(creatorSource.platform, s.platform), eq(creatorSource.file, s.file)))
      .limit(1)
  )[0];
  if (existing) {
    await d
      .update(creatorSource)
      .set({ handle: s.handle, line: s.line, category: s.category, confidence: s.confidence, ...(s.externalId ? { externalId: s.externalId } : {}) })
      .where(eq(creatorSource.id, existing.id));
    return;
  }
  // the same handle or channel id may already belong to another row (two CSV lines for one channel): keep the first
  if (s.handle) {
    const dup = await d.select({ id: creatorSource.id }).from(creatorSource).where(and(eq(creatorSource.platform, s.platform), eq(creatorSource.handle, s.handle))).limit(1);
    if (dup.length) return;
  }
  if (s.externalId) {
    const dup = await d.select({ id: creatorSource.id }).from(creatorSource).where(and(eq(creatorSource.platform, s.platform), eq(creatorSource.externalId, s.externalId))).limit(1);
    if (dup.length) return;
  }
  await d.insert(creatorSource).values(s);
}

export type YtSource = {
  sourceId: number;
  creatorId: number;
  name: string;
  kind: string;
  laneId: string | null;
  handle: string | null;
  externalId: string | null;
  uploadsPlaylist: string | null;
  confidence: string | null;
  lastPolledAt: Date | null;
};

const ytCols = {
  sourceId: creatorSource.id,
  creatorId: creator.id,
  name: creator.name,
  kind: creator.kind,
  laneId: creator.laneId,
  handle: creatorSource.handle,
  externalId: creatorSource.externalId,
  uploadsPlaylist: creatorSource.uploadsPlaylist,
  confidence: creatorSource.confidence,
  lastPolledAt: creatorSource.lastPolledAt,
};

/** Every YouTube source, resolved or not. */
export async function youtubeSources(): Promise<YtSource[]> {
  const d = await db();
  return d.select(ytCols).from(creatorSource).innerJoin(creator, eq(creator.id, creatorSource.creatorId)).where(eq(creatorSource.platform, "youtube")).orderBy(asc(creator.rank), asc(creator.id));
}

export async function resolvedSources(): Promise<(YtSource & { externalId: string })[]> {
  return (await youtubeSources()).filter((s): s is YtSource & { externalId: string } => !!s.externalId);
}

export async function sourceByChannelId(ytId: string): Promise<(YtSource & { externalId: string }) | undefined> {
  const d = await db();
  const r = await d
    .select(ytCols)
    .from(creatorSource)
    .innerJoin(creator, eq(creator.id, creatorSource.creatorId))
    .where(and(eq(creatorSource.platform, "youtube"), eq(creatorSource.externalId, ytId)))
    .limit(1);
  return r[0] as (YtSource & { externalId: string }) | undefined;
}

/**
 * Record what the API says about a source. Returns false when the channel id already belongs to another source
 * (two CSV rows for one channel): this duplicate stays unresolved and is not shown.
 */
export async function setSourceResolved(
  s: YtSource,
  info: { ytId: string; name: string; handle: string | null; uploadsPlaylist: string | null; avatar: string | null },
  opts: { confidence?: string } = {},
): Promise<boolean> {
  const d = await db();
  const dupe = (await d.select({ id: creatorSource.id }).from(creatorSource).where(and(eq(creatorSource.platform, "youtube"), eq(creatorSource.externalId, info.ytId))).limit(1))[0];
  // another row already holds this channel: leave this one unresolved (it is not retried for a week)
  if (dupe && dupe.id !== s.sourceId) return false;
  await d
    .update(creatorSource)
    .set({ externalId: info.ytId, handle: info.handle ?? s.handle, uploadsPlaylist: info.uploadsPlaylist, ...(opts.confidence ? { confidence: opts.confidence } : {}) })
    .where(eq(creatorSource.id, s.sourceId));
  await d
    .update(creator)
    .set({ avatar: info.avatar, ...(s.kind === "channel" ? { name: info.name } : {}) })
    .where(eq(creator.id, s.creatorId));
  return true;
}

export async function markPolled(sourceId: number) {
  const d = await db();
  await d.update(creatorSource).set({ lastPolledAt: new Date() }).where(eq(creatorSource.id, sourceId));
}

export type VideoInput = { ytId: string; title: string; thumb: string | null; publishedAt: number; durationS: number | null };

/** Insert or refresh a video. Anything older than the retention window is ignored. */
export async function upsertVideo(
  src: { creatorId: number; laneId: string | null },
  v: VideoInput,
  via: "websub" | "poll" | "seed",
  opts: { live?: boolean } = {},
): Promise<{ inserted: boolean }> {
  if (opts.live) return { inserted: false };
  if (Date.now() - v.publishedAt > RETENTION_MS) return { inserted: false };
  const d = await db();
  const format = formatFor(v.durationS, v.title);
  const thumb = v.thumb ?? `https://i.ytimg.com/vi/${v.ytId}/mqdefault.jpg`;
  const existed = (await d.select({ id: contentItem.id }).from(contentItem).where(and(eq(contentItem.platform, "youtube"), eq(contentItem.externalId, v.ytId))).limit(1)).length > 0;
  await d
    .insert(contentItem)
    .values({
      platform: "youtube",
      externalId: v.ytId,
      creatorId: src.creatorId,
      laneId: src.laneId,
      title: v.title,
      thumbUrl: thumb,
      publishedAt: new Date(v.publishedAt),
      durationS: v.durationS,
      format,
      detectedAt: new Date(),
      via,
    })
    .onConflictDoUpdate({
      target: [contentItem.platform, contentItem.externalId],
      set: {
        title: v.title,
        thumbUrl: thumb,
        ...(v.durationS != null ? { durationS: v.durationS, format } : {}),
      },
    });
  return { inserted: !existed };
}

export async function knownVideoIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const d = await db();
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 400) {
    const rows = await d.select({ id: contentItem.externalId }).from(contentItem).where(and(eq(contentItem.platform, "youtube"), inArray(contentItem.externalId, ids.slice(i, i + 400))));
    for (const r of rows) out.add(r.id);
  }
  return out;
}

export async function videosMissingDuration(limit = 100): Promise<string[]> {
  const d = await db();
  const rows = await d.select({ id: contentItem.externalId }).from(contentItem).where(isNull(contentItem.durationS)).orderBy(desc(contentItem.publishedAt)).limit(limit);
  return rows.map((r) => r.id);
}

/** The 30-day cleanup. Watch events for deleted videos go with them (foreign key cascade). */
export async function deleteOldContent(now = Date.now()): Promise<number> {
  const d = await db();
  const cutoff = new Date(now - RETENTION_MS);
  const old = await d.select({ id: contentItem.id }).from(contentItem).where(lt(contentItem.publishedAt, cutoff));
  if (!old.length) return 0;
  for (let i = 0; i < old.length; i += 400) {
    const ids = old.slice(i, i + 400).map((r) => r.id);
    await d.delete(schema.watchEvent).where(inArray(schema.watchEvent.contentId, ids));
    await d.delete(contentItem).where(inArray(contentItem.id, ids));
  }
  return old.length;
}

// ---- WebSub subscriptions ----
export const topicFor = (ytId: string) => `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${ytId}`;

export async function markSubscriptionRequested(ytId: string, error?: string) {
  const d = await db();
  const row = { channelId: ytId, topic: topicFor(ytId), status: error ? "failed" : "pending", requestedAt: new Date(), lastError: error ?? null };
  await d.insert(websubSubscription).values(row).onConflictDoUpdate({ target: websubSubscription.channelId, set: { status: row.status, requestedAt: row.requestedAt, lastError: row.lastError } });
}

export async function recordLease(ytId: string, leaseSeconds: number) {
  const d = await db();
  const expiresAt = new Date(Date.now() + leaseSeconds * 1000);
  await d
    .insert(websubSubscription)
    .values({ channelId: ytId, topic: topicFor(ytId), status: "active", expiresAt })
    .onConflictDoUpdate({ target: websubSubscription.channelId, set: { status: "active", expiresAt, lastError: null } });
}

export async function subscriptionMap(): Promise<Map<string, { status: string; expiresAt: Date | null }>> {
  const d = await db();
  const rows = await d.select().from(websubSubscription);
  return new Map(rows.map((r) => [r.channelId, { status: r.status, expiresAt: r.expiresAt }]));
}

export async function counts() {
  const d = await db();
  const one = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  return {
    creators: await one(d.select({ n: sql<number>`count(*)` }).from(creator)),
    sources: await one(d.select({ n: sql<number>`count(*)` }).from(creatorSource).where(sql`${creatorSource.externalId} is not null`)),
    videos: await one(d.select({ n: sql<number>`count(*)` }).from(contentItem)),
    users: await one(d.select({ n: sql<number>`count(*)` }).from(schema.user)),
  };
}
