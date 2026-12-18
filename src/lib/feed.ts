import { and, desc, eq, gt, inArray, lte, notInArray, or } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { isLaneId, laneLabel, LANE_IDS } from "./lanes.ts";
import { rankFeed, BACKFILL_WEIGHT, HOUR, type Cand, type UserCtx } from "./rank.ts";
import { creatorsWithTopics, topicsOfCreators, userTopicRows } from "./topics.ts";
import { SKIPPED_LANE_WEIGHT, tickedCreatorIds, userLaneRows } from "./user-data.ts";
import { RETENTION_MS } from "./catalog.ts";

const { contentItem, creator, userCreator, watchEvent } = schema;

export type FeedItem = {
  id: number;
  ytId: string;
  title: string;
  thumb: string | null;
  creatorId: number;
  channel: string;
  avatar: string | null;
  lane: string | null;
  format: "short" | "long";
  durationS: number | null;
  publishedAt: number;
  isNew: boolean;
  reason: string;
  /** outside the user's interests: only here to fill a thin feed */
  explore: boolean;
};

export type FeedPage = {
  items: FeedItem[];
  nextOffset: number | null;
  total: number;
  /** the moment this ranking was made: pass it back for later pages so paging stays steady */
  asof: number;
  /** the tabs: the user's lanes, then their own topics (id "t:<slug>") */
  lanes: { id: string; label: string; weight: number; kind: "lane" | "topic" }[];
};

const NEW_MS = 6 * HOUR;
const CANDIDATE_LIMIT = 700;

const BACKFILL_LIMIT = 160;
const BACKFILL_PER_CREATOR = 3;
/** A pool built from fewer creators than this is topped up too, however many videos they posted. */
const THIN_CREATORS = 15;
/** Fewer than this many matching videos and the feed is topped up with things outside the user's interests. */
const THIN_POOL = 120;

type Row = { id: number; ytId: string; title: string; thumb: string | null; creatorId: number; channel: string; avatar: string | null; laneId: string | null; format: "short" | "long"; durationS: number | null; publishedAt: Date; popular: boolean };
type Pool = { rows: Row[]; cands: Cand[]; ctx: UserCtx; laneWeights: Map<string, number>; topicWeights: Map<string, { label: string; weight: number }> };

const SELECT = {
  id: contentItem.id,
  ytId: contentItem.externalId,
  title: contentItem.title,
  thumb: contentItem.thumbUrl,
  creatorId: contentItem.creatorId,
  channel: creator.name,
  avatar: creator.avatar,
  laneId: contentItem.laneId,
  format: contentItem.format,
  durationS: contentItem.durationS,
  publishedAt: contentItem.publishedAt,
  popular: creator.popular,
};

/**
 * Everything this user may see right now, inside the 30-day window, minus muted creators and hidden videos:
 * videos in their lanes, videos from creators carrying one of their topics, and videos from creators they ticked.
 * When that is thin (a niche interest, a quiet week) it is topped up with other recent videos at a low weight.
 * `opts.lane` narrows to one tab: a lane id, or "t:<topic>".
 */
async function loadPool(userId: string, opts: { lane?: string | null; now: number; detectedAfter?: number }): Promise<Pool> {
  const d = await db();
  const lanes = await userLaneRows(userId);
  const topics = await userTopicRows(userId);
  const hasAny = lanes.length > 0 || topics.length > 0;
  const laneWeights = new Map(hasAny ? lanes.map((l) => [l.laneId, l.weight]) : LANE_IDS.map((l) => [l, SKIPPED_LANE_WEIGHT] as const));
  const topicWeights = new Map(topics.map((t) => [t.id, { label: t.label, weight: t.weight }]));
  const ticked = new Set(await tickedCreatorIds(userId));

  const tab = opts.lane ?? null;
  const tabTopic = tab?.startsWith("t:") ? tab.slice(2) : null;
  const laneIds = [...laneWeights.keys()].filter((l) => !tab || l === tab);
  const topicCreators = new Set(await creatorsWithTopics([...topicWeights.keys()].filter((t) => !tab || t === tabTopic)));

  const since = new Date(opts.now - RETENTION_MS);
  const muted = (await d.select({ id: userCreator.creatorId }).from(userCreator).where(and(eq(userCreator.userId, userId), gt(userCreator.mutedUntil, new Date(opts.now))))).map((r) => r.id);
  const events = await d.select({ contentId: watchEvent.contentId, type: watchEvent.type }).from(watchEvent).where(and(eq(watchEvent.userId, userId), gt(watchEvent.createdAt, since)));
  const hidden = new Set(events.filter((e) => e.type === "hide").map((e) => e.contentId));
  const seen = new Set(events.filter((e) => e.type !== "hide").map((e) => e.contentId));

  const base = [gt(contentItem.publishedAt, since), lte(contentItem.publishedAt, new Date(opts.now)), muted.length ? notInArray(contentItem.creatorId, muted) : undefined, opts.detectedAfter ? gt(contentItem.detectedAt, new Date(opts.detectedAfter)) : undefined];
  const relevant = or(
    laneIds.length ? inArray(contentItem.laneId, laneIds) : undefined,
    topicCreators.size ? inArray(contentItem.creatorId, [...topicCreators]) : undefined,
    !tab && ticked.size ? inArray(contentItem.creatorId, [...ticked]) : undefined,
  );
  const mine: Row[] = relevant
    ? ((await d.select(SELECT).from(contentItem).innerJoin(creator, eq(creator.id, contentItem.creatorId)).where(and(relevant, ...base)).orderBy(desc(contentItem.publishedAt)).limit(CANDIDATE_LIMIT)) as Row[])
    : [];
  let rows = mine;
  const mineIds = new Set(mine.map((r) => r.id));
  if (!tab && !opts.detectedAfter && (mine.length < THIN_POOL || new Set(mine.map((r) => r.creatorId)).size < THIN_CREATORS)) {
    const more = (await d.select(SELECT).from(contentItem).innerJoin(creator, eq(creator.id, contentItem.creatorId)).where(and(...base)).orderBy(desc(contentItem.publishedAt)).limit(BACKFILL_LIMIT * 4 + mine.length)) as Row[];
    // a few recent videos from each of many creators, not one busy channel's whole month
    const perCreator = new Map<number, number>();
    const fill = more.filter((r) => {
      if (mineIds.has(r.id)) return false;
      const n = perCreator.get(r.creatorId) ?? 0;
      perCreator.set(r.creatorId, n + 1);
      return n < BACKFILL_PER_CREATOR;
    });
    rows = [...mine, ...fill.slice(0, BACKFILL_LIMIT)];
  }
  rows = rows.filter((r) => !hidden.has(r.id));

  const topicsBy = await topicsOfCreators([...new Set(rows.map((r) => r.creatorId))]);
  const cands: Cand[] = rows.map((r) => {
    const lw = r.laneId ? laneWeights.get(r.laneId) : undefined;
    const tw = Math.max(0, ...(topicsBy.get(r.creatorId) ?? []).map((t) => topicWeights.get(t)?.weight ?? 0));
    const matched = lw !== undefined || tw > 0 || ticked.has(r.creatorId);
    const rel = matched ? Math.max(lw ?? 0, tw, ticked.has(r.creatorId) ? SKIPPED_LANE_WEIGHT : 0) : BACKFILL_WEIGHT;
    // the run caps and the spread work on "what kind of thing is this": its lane, else its first topic, else other
    const group = r.laneId ?? (topicsBy.get(r.creatorId) ?? [])[0] ?? "other";
    return { id: r.id, creatorId: r.creatorId, laneId: group, format: r.format, publishedAt: r.publishedAt.getTime(), popular: r.popular, rel, explore: !matched };
  });
  return { rows, cands, ctx: { laneWeights, ticked, seen }, laneWeights, topicWeights };
}

export async function getFeed(userId: string, opts: { lane?: string | null; offset?: number; limit?: number; asof?: number }): Promise<FeedPage> {
  const now = opts.asof && opts.asof > 0 ? opts.asof : Date.now();
  const lane = opts.lane && (isLaneId(opts.lane) || /^t:[\p{L}\p{N}-]{2,40}$/u.test(opts.lane)) ? opts.lane : null;
  const offset = Math.max(0, opts.offset ?? 0);
  const limit = Math.min(60, Math.max(1, opts.limit ?? 24));

  const { rows, cands, ctx, laneWeights, topicWeights } = await loadPool(userId, { lane, now });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ranked = rankFeed(cands, ctx, now);

  const items: FeedItem[] = ranked.slice(offset, offset + limit).map((s) => {
    const r = byId.get(s.id)!;
    const isNew = now - s.publishedAt < NEW_MS;
    const reason = isNew ? "" : s.slot === "ticked" ? "You picked this one" : s.slot === "discovery" ? (r.laneId ? `Popular in ${laneLabel(r.laneId)}` : "Popular here") : s.slot === "explore" ? "More to explore" : "";
    return {
      id: r.id,
      ytId: r.ytId,
      title: r.title,
      thumb: r.thumb,
      creatorId: r.creatorId,
      channel: r.channel,
      avatar: r.avatar,
      lane: r.laneId,
      format: r.format,
      durationS: r.durationS,
      publishedAt: r.publishedAt.getTime(),
      isNew,
      reason,
      explore: s.slot === "explore",
    };
  });
  return {
    items,
    nextOffset: offset + limit < ranked.length ? offset + limit : null,
    total: ranked.length,
    asof: now,
    lanes: [
      ...LANE_IDS.filter((l) => laneWeights.has(l)).map((l) => ({ id: l, label: laneLabel(l), weight: laneWeights.get(l)!, kind: "lane" as const })),
      ...[...topicWeights].map(([id, t]) => ({ id: `t:${id}`, label: t.label, weight: t.weight, kind: "topic" as const })),
    ],
  };
}

/** How many videos reached this user's pool after `since`: the "New videos" pill. */
export async function countNew(userId: string, since: number, lane?: string | null): Promise<number> {
  const { rows } = await loadPool(userId, { lane: lane && (isLaneId(lane) || lane.startsWith("t:")) ? lane : null, now: Date.now(), detectedAfter: since });
  return rows.length;
}
