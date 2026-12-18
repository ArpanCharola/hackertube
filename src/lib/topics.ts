import { and, eq, inArray, like, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { LANES } from "./lanes.ts";

const { topic, creatorTopic, userTopic, creator, creatorSource, contentItem } = schema;

/** "Formula 1 " -> "formula-1". Any language: letters and digits of any script are kept. */
export function slugTopic(label: string): string {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function cleanLabel(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 40);
}

/** Split a CSV category ("Rap/Music", "Podcast, Politics; News") into topic labels. */
export function topicsFromCategory(category: string | null | undefined): string[] {
  if (!category) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of category.split(/[,;/|&]+|\band\b/i)) {
    const label = cleanLabel(part);
    const slug = slugTopic(label);
    if (slug.length < 2 || /^(not-found|n-a|none|general|other|unknown)$/.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    out.push(label);
  }
  return out;
}

export async function upsertTopic(label: string): Promise<{ id: string; label: string } | null> {
  const l = cleanLabel(label);
  const id = slugTopic(l);
  if (id.length < 2) return null;
  const d = await db();
  await d.insert(topic).values({ id, label: l }).onConflictDoNothing();
  return { id, label: (await d.select({ label: topic.label }).from(topic).where(eq(topic.id, id)).limit(1))[0]?.label ?? l };
}

export async function setCreatorTopics(creatorId: number, labels: string[]) {
  const d = await db();
  for (const label of labels) {
    const t = await upsertTopic(label);
    if (t) await d.insert(creatorTopic).values({ creatorId, topicId: t.id }).onConflictDoNothing();
  }
}

export async function userTopicRows(userId: string) {
  const d = await db();
  return d.select({ id: topic.id, label: topic.label, weight: userTopic.weight }).from(userTopic).innerJoin(topic, eq(topic.id, userTopic.topicId)).where(eq(userTopic.userId, userId));
}

export async function setUserTopic(userId: string, label: string, on: boolean): Promise<{ id: string; label: string } | null> {
  const d = await db();
  if (on) {
    const t = await upsertTopic(label);
    if (!t) return null;
    await d.insert(userTopic).values({ userId, topicId: t.id, weight: 1 }).onConflictDoNothing();
    return t;
  }
  const id = slugTopic(label);
  await d.delete(userTopic).where(and(eq(userTopic.userId, userId), eq(userTopic.topicId, id)));
  return null;
}

/** Topics of every creator in a list, as creatorId -> slugs. */
export async function topicsOfCreators(ids: number[]): Promise<Map<number, string[]>> {
  const m = new Map<number, string[]>();
  if (!ids.length) return m;
  const d = await db();
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await d.select().from(creatorTopic).where(inArray(creatorTopic.creatorId, ids.slice(i, i + 500)));
    for (const r of rows) m.set(r.creatorId, [...(m.get(r.creatorId) ?? []), r.topicId]);
  }
  return m;
}

/** Creator ids that carry any of these topics. */
export async function creatorsWithTopics(topicIds: string[]): Promise<number[]> {
  if (!topicIds.length) return [];
  const d = await db();
  return (await d.select({ id: creatorTopic.creatorId }).from(creatorTopic).where(inArray(creatorTopic.topicId, topicIds))).map((r) => r.id);
}

/**
 * Creators for a topic the user typed. Matches the topic tags first, then falls back to the creator's name or CSV
 * category containing the words, so "bhajan" finds a channel tagged "Devotional/Bhajan" and one named "Bhajan Club".
 */
export async function creatorsForTopic(topicId: string, label: string, limit = 12): Promise<{ id: number; name: string; avatar: string | null; kind: string; recent: number }[]> {
  const d = await db();
  const words = label.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
  const textMatch = words.length ? or(...words.flatMap((w) => [like(sql`lower(${creator.name})`, `%${w}%`), like(sql`lower(${creatorSource.category})`, `%${w}%`)])) : undefined;
  const since = new Date(Date.now() - 30 * 24 * 3_600_000);
  const rows = await d
    .select({ id: creator.id, name: creator.name, avatar: creator.avatar, kind: creator.kind, rank: creator.rank, tagged: sql<number>`max(case when ${creatorTopic.topicId} = ${topicId} then 1 else 0 end)`, recent: sql<number>`(select count(*) from ${contentItem} where ${contentItem.creatorId} = ${creator.id} and ${contentItem.publishedAt} > ${since.getTime()})` })
    .from(creator)
    .innerJoin(creatorSource, and(eq(creatorSource.creatorId, creator.id), eq(creatorSource.platform, "youtube"), sql`${creatorSource.externalId} is not null`))
    .leftJoin(creatorTopic, eq(creatorTopic.creatorId, creator.id))
    .where(textMatch ? or(eq(creatorTopic.topicId, topicId), textMatch) : eq(creatorTopic.topicId, topicId))
    .groupBy(creator.id);
  return rows
    .map((r) => ({ ...r, recent: Number(r.recent) }))
    .sort((a, b) => b.tagged - a.tagged || Number(b.recent > 0) - Number(a.recent > 0) || a.rank - b.rank)
    .slice(0, limit)
    .map(({ id, name, avatar, kind, recent }) => ({ id, name, avatar, kind, recent }));
}

/** Suggestion chips for onboarding: topics that real creators carry and that are not one of the seven lanes. */
export async function suggestTopics(limit = 14): Promise<{ id: string; label: string }[]> {
  const d = await db();
  const laneSlugs = new Set(LANES.flatMap((l) => [l.id, slugTopic(l.label), ...l.aliases.map(slugTopic)]));
  const rows = await d
    .select({ id: topic.id, label: topic.label, n: sql<number>`count(*)` })
    .from(topic)
    .innerJoin(creatorTopic, eq(creatorTopic.topicId, topic.id))
    .groupBy(topic.id)
    .orderBy(sql`count(*) desc`)
    .limit(limit * 3);
  return rows.filter((r) => !laneSlugs.has(r.id)).slice(0, limit).map(({ id, label }) => ({ id, label }));
}

/** Re-derive creator topics from the CSV categories already stored on their sources. Safe to run any time. */
export async function backfillTopicsFromSources(): Promise<number> {
  const d = await db();
  const rows = await d.select({ creatorId: creatorSource.creatorId, category: creatorSource.category }).from(creatorSource);
  let n = 0;
  for (const r of rows) {
    const labels = topicsFromCategory(r.category);
    if (labels.length) {
      await setCreatorTopics(r.creatorId, labels);
      n++;
    }
  }
  return n;
}
