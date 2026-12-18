import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { LANES } from "./lanes.ts";
import { clampWeight, MUTE_MS, WEIGHT_DELTA } from "./rank.ts";
import { creatorsForTopic, userTopicRows } from "./topics.ts";

const { user, userLane, userTopic, creatorTopic, userCreator, watchEvent, contentItem, creator, creatorSource } = schema;

export const SKIPPED_LANE_WEIGHT = 0.5;
export const PICKED_LANE_WEIGHT = 1;
export const MIN_LANES = 2;
export const GRID_MAX = 12;

export async function userLaneRows(userId: string) {
  const d = await db();
  return d.select({ laneId: userLane.laneId, weight: userLane.weight }).from(userLane).where(eq(userLane.userId, userId));
}

export async function tickedCreatorIds(userId: string): Promise<number[]> {
  const d = await db();
  const rows = await d.select({ id: userCreator.creatorId }).from(userCreator).where(and(eq(userCreator.userId, userId), eq(userCreator.ticked, true)));
  return rows.map((r) => r.id);
}

/** Tap on a lane: saved straight away. Unpicking a lane also drops the creators ticked in it. */
export async function setLane(userId: string, laneId: string, on: boolean) {
  const d = await db();
  if (on) {
    await d.insert(userLane).values({ userId, laneId, weight: PICKED_LANE_WEIGHT }).onConflictDoNothing();
    return;
  }
  await d.delete(userLane).where(and(eq(userLane.userId, userId), eq(userLane.laneId, laneId)));
  const inLane = await d.select({ id: creator.id }).from(creator).where(eq(creator.laneId, laneId));
  if (inLane.length) await d.delete(userCreator).where(and(eq(userCreator.userId, userId), inArray(userCreator.creatorId, inLane.map((c) => c.id)), eq(userCreator.ticked, true)));
}

/** "Skip" on the lane screen: every lane, at half weight, so nothing is ruled out but nothing is favoured. */
export async function skipLanes(userId: string) {
  const d = await db();
  await d.delete(userLane).where(eq(userLane.userId, userId));
  await d.insert(userLane).values(LANES.map((l) => ({ userId, laneId: l.id, weight: SKIPPED_LANE_WEIGHT })));
}

export async function setStep(userId: string, step: number) {
  const d = await db();
  await d.update(user).set({ onboardStep: step, updatedAt: new Date() }).where(eq(user.id, userId));
}

export async function finishOnboarding(userId: string) {
  const d = await db();
  await d.update(user).set({ onboardedAt: new Date(), onboardStep: 4, updatedAt: new Date() }).where(eq(user.id, userId));
}

export async function setTick(userId: string, creatorId: number, on: boolean) {
  const d = await db();
  const row = (await d.select().from(userCreator).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, creatorId))).limit(1))[0];
  if (on) {
    if (row) await d.update(userCreator).set({ ticked: true }).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, creatorId)));
    else await d.insert(userCreator).values({ userId, creatorId, ticked: true });
  } else if (row) {
    if (row.mutedUntil && row.mutedUntil.getTime() > Date.now()) await d.update(userCreator).set({ ticked: false }).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, creatorId)));
    else await d.delete(userCreator).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, creatorId)));
  }
}

export type GridCreator = { id: number; name: string; avatar: string | null; kind: string; recent: number; ticked: boolean };
export type GridLane = { id: string; label: string; kind: "lane" | "topic"; creators: GridCreator[] };

/**
 * The creator grid for onboarding screen 3: up to 12 popular creators per lane, ones that posted in the last
 * 30 days first, then the catalogue's own order. Never ordered by views or likes.
 */
export async function creatorGrid(userId: string, laneIds: string[]): Promise<GridLane[]> {
  const d = await db();
  const ticked = new Set(await tickedCreatorIds(userId));
  const since = new Date(Date.now() - 30 * 24 * HOURS);
  const recentRows = await d
    .select({ creatorId: contentItem.creatorId, n: sql<number>`count(*)` })
    .from(contentItem)
    .where(gt(contentItem.publishedAt, since))
    .groupBy(contentItem.creatorId);
  const recent = new Map(recentRows.map((r) => [r.creatorId, Number(r.n)]));
  const rows = await d
    .select({ id: creator.id, name: creator.name, avatar: creator.avatar, kind: creator.kind, laneId: creator.laneId, rank: creator.rank })
    .from(creator)
    .innerJoin(creatorSource, and(eq(creatorSource.creatorId, creator.id), eq(creatorSource.platform, "youtube"), sql`${creatorSource.externalId} is not null`))
    .where(and(eq(creator.popular, true), laneIds.length ? inArray(creator.laneId, laneIds) : sql`0`));
  const laneSections: GridLane[] = LANES.filter((l) => laneIds.includes(l.id)).map((l) => ({
    id: l.id,
    label: l.label,
    kind: "lane" as const,
    creators: rows
      .filter((r) => r.laneId === l.id)
      .map((r) => ({ id: r.id, name: r.name, avatar: r.avatar, kind: r.kind, recent: recent.get(r.id) ?? 0, ticked: ticked.has(r.id), rank: r.rank }))
      .sort((a, b) => Number(b.recent > 0) - Number(a.recent > 0) || a.rank - b.rank)
      .slice(0, GRID_MAX)
      .map(({ rank: _rank, ...c }) => c),
  }));
  // the user's own topics: creators carrying the topic that are not already on screen in a lane section
  const shown = new Set(laneSections.flatMap((s) => s.creators.map((c) => c.id)));
  const topicSections: GridLane[] = [];
  for (const t of await userTopicRows(userId)) {
    const found = await creatorsForTopic(t.id, t.label, GRID_MAX + shown.size);
    const creators = found.filter((c) => !shown.has(c.id) || ticked.has(c.id)).slice(0, GRID_MAX).map((c) => ({ ...c, ticked: ticked.has(c.id) }));
    topicSections.push({ id: `t:${t.id}`, label: t.label, kind: "topic", creators });
  }
  return [...laneSections, ...topicSections];
}
const HOURS = 3_600_000;

/** Record a watch event and nudge the lane weight. Each of watch_30s / finish / skip counts once per video. */
export async function recordWatch(userId: string, content: { id: number; creatorId: number; laneId: string | null }, type: "open" | "watch_30s" | "finish" | "skip" | "hide", seconds = 0): Promise<boolean> {
  const d = await db();
  if (type !== "open") {
    const dupe = await d.select({ id: watchEvent.id }).from(watchEvent).where(and(eq(watchEvent.userId, userId), eq(watchEvent.contentId, content.id), eq(watchEvent.type, type))).limit(1);
    if (dupe.length) return false;
  }
  await d.insert(watchEvent).values({ userId, contentId: content.id, creatorId: content.creatorId, laneId: content.laneId, type, seconds });
  if (type !== "open") await nudgeInterests(userId, content, WEIGHT_DELTA[type]);
  return true;
}

export async function nudgeLane(userId: string, laneId: string, delta: number) {
  const d = await db();
  const row = (await d.select({ w: userLane.weight }).from(userLane).where(and(eq(userLane.userId, userId), eq(userLane.laneId, laneId))).limit(1))[0];
  if (!row) return;
  await d.update(userLane).set({ weight: clampWeight(row.w + delta) }).where(and(eq(userLane.userId, userId), eq(userLane.laneId, laneId)));
}

/** A watch signal moves the video's lane and any of the user's own topics that the creator carries. */
export async function nudgeInterests(userId: string, content: { creatorId: number; laneId: string | null }, delta: number) {
  if (content.laneId) await nudgeLane(userId, content.laneId, delta);
  const d = await db();
  const mine = await d
    .select({ id: userTopic.topicId, w: userTopic.weight })
    .from(userTopic)
    .innerJoin(creatorTopic, and(eq(creatorTopic.topicId, userTopic.topicId), eq(creatorTopic.creatorId, content.creatorId)))
    .where(eq(userTopic.userId, userId));
  for (const t of mine) await d.update(userTopic).set({ weight: clampWeight(t.w + delta) }).where(and(eq(userTopic.userId, userId), eq(userTopic.topicId, t.id)));
}

/** Hide a video: a small step down on its lane, the video never returns, and its creator is muted for 7 days. */
export async function hideVideo(userId: string, content: { id: number; creatorId: number; laneId: string | null }) {
  const first = await recordWatch(userId, content, "hide");
  if (!first) return;
  const d = await db();
  const until = new Date(Date.now() + MUTE_MS);
  const row = (await d.select().from(userCreator).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, content.creatorId))).limit(1))[0];
  if (row) await d.update(userCreator).set({ mutedUntil: until }).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, content.creatorId)));
  else await d.insert(userCreator).values({ userId, creatorId: content.creatorId, ticked: false, mutedUntil: until });
}

/** Undo a hide made a moment ago: give back the weight, drop the mute, show the video again. */
export async function unhideVideo(userId: string, content: { id: number; creatorId: number; laneId: string | null }) {
  const d = await db();
  const gone = await d.delete(watchEvent).where(and(eq(watchEvent.userId, userId), eq(watchEvent.contentId, content.id), eq(watchEvent.type, "hide"))).returning({ id: watchEvent.id });
  if (!gone.length) return;
  await nudgeInterests(userId, content, -WEIGHT_DELTA.hide);
  const row = (await d.select().from(userCreator).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, content.creatorId))).limit(1))[0];
  if (!row) return;
  if (row.ticked) await d.update(userCreator).set({ mutedUntil: null }).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, content.creatorId)));
  else await d.delete(userCreator).where(and(eq(userCreator.userId, userId), eq(userCreator.creatorId, content.creatorId)));
}
