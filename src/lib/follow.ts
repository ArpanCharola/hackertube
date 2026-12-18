import { and, count, eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { upsertCreator, upsertSource } from "./catalog.ts";
import { setCreatorTopics } from "./topics.ts";
import { setTick } from "./user-data.ts";

const { creatorSource, userCreator } = schema;

export type CreatorSpec = {
  platform: "youtube" | "instagram";
  name: string;
  /** with or without the @ */
  handle: string | null;
  /** YouTube channel id (UC...) */
  ytId?: string | null;
  category?: string | null;
  laneId?: string | null;
  topics?: string[];
  file: string;
  line: number;
  popular?: boolean;
};

/** "@Name", "youtube.com/@Name" or "Name" -> "name". Returns null for anything that is not a plausible handle. */
export function cleanHandle(raw: string): string | null {
  const m = raw.trim().match(/(?:^|\/)@?([\p{L}\p{N}._-]{3,60})\/?$/u);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Find the creator behind this spec, or create it. No network. An existing creator (same handle or channel id,
 * whichever file it came from) is reused and only gains topics, so a seed creator keeps its lane.
 */
export async function ensureCreator(spec: CreatorSpec): Promise<number> {
  const d = await db();
  const bare = spec.handle ? spec.handle.replace(/^@/, "").toLowerCase() : null;
  // YouTube handles are stored the way the CSV seed stores them: with the @
  const handle = bare && spec.platform === "youtube" ? `@${bare}` : bare;
  let existing: number | undefined;
  if (spec.ytId) existing = (await d.select({ id: creatorSource.creatorId }).from(creatorSource).where(and(eq(creatorSource.platform, spec.platform), eq(creatorSource.externalId, spec.ytId))).limit(1))[0]?.id;
  if (existing === undefined && handle) existing = (await d.select({ id: creatorSource.creatorId }).from(creatorSource).where(and(eq(creatorSource.platform, spec.platform), eq(creatorSource.handle, handle))).limit(1))[0]?.id;
  let id = existing;
  if (id === undefined) {
    const key = spec.platform === "instagram" ? `instagram:${bare ?? spec.name.toLowerCase()}` : (bare ?? spec.ytId ?? spec.name.toLowerCase());
    id = (await upsertCreator({ key, name: spec.name, kind: "channel", laneId: spec.laneId ?? null, popular: !!spec.popular, rank: 1000 })).id;
    await upsertSource({ creatorId: id, platform: spec.platform, handle, externalId: spec.ytId ?? null, file: spec.file, line: spec.line, category: spec.category ?? null, confidence: "user-added" });
  }
  const labels = [...(spec.topics ?? [])];
  if (labels.length) await setCreatorTopics(id, labels);
  return id;
}

export async function follow(userId: string, creatorId: number) {
  await setTick(userId, creatorId, true);
}

/** How many creators this user has added by hand (each one costs YouTube quota to resolve). */
export async function addedCreatorCount(userId: string): Promise<number> {
  const d = await db();
  const r = await d
    .select({ n: count() })
    .from(userCreator)
    .innerJoin(creatorSource, and(eq(creatorSource.creatorId, userCreator.creatorId), eq(creatorSource.file, "user-added")))
    .where(eq(userCreator.userId, userId));
  return r[0]?.n ?? 0;
}
