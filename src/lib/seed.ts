import { backfillTopicsFromSources } from "./topics.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ensureLanes, getMeta, setMeta, upsertCreator, upsertSource } from "./catalog.ts";
import { mapInstagramRow, mapPersonRow, mapYoutubeRow, parseCsvObjects, type SourceRow } from "./csv.ts";
import { categoryToLane, classifyLane, normalizeLane, type LaneId } from "./lanes.ts";

export const FILES = { youtube: "youtube-channels.csv", people: "personalities.csv", instagram: "instagram-accounts.csv" } as const;

export type Skipped = { file: string; line: number; name: string; reason: string };

export type SeedReport = {
  at: number;
  dir: string;
  missingFiles: string[];
  youtube: { added: number; updated: number };
  people: { added: number; updated: number; nameOnly: number };
  instagram: { added: number; updated: number };
  skipped: Skipped[];
};

export function dataDir(): string {
  return process.env.DATA_DIR || "data";
}

/** Optional data/lane-map.json: {"General": "Build"} pins a CSV category to a lane. */
function loadLaneMap(dir: string): Record<string, LaneId> {
  const f = join(dir, "lane-map.json");
  if (!existsSync(f)) return {};
  const out: Record<string, LaneId> = {};
  for (const [k, v] of Object.entries(JSON.parse(readFileSync(f, "utf8")) as Record<string, string>)) {
    const lane = normalizeLane(v);
    if (lane) out[k.trim().toLowerCase()] = lane;
  }
  return out;
}

/** YouTube categories map by the agreed table; anything left over goes through the lane map, then keywords. */
export function youtubeLane(row: SourceRow, map: Record<string, LaneId>): LaneId | null {
  const cat = row.category?.trim().toLowerCase() ?? "";
  return categoryToLane(row.category) ?? (cat ? map[cat] : undefined) ?? classifyLane(row.covers ?? "") ?? null;
}

/** A note with two or more words ("Seedhe Maut") means the name alone is not enough to pick a channel safely. */
const ambiguous = (notes: string | null) => (notes ?? "").trim().split(/\s+/).filter(Boolean).length >= 2;

const nameKey = (s: string) => "name:" + s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * Load the three CSVs into creator / creator_source. Safe to run again: rows are matched by handle or name, never duplicated.
 * Rows that cannot be used are returned in `skipped` so they can be printed.
 */
export async function seedFromCsv(dir = dataDir()): Promise<SeedReport> {
  await ensureLanes();
  const map = loadLaneMap(dir);
  const rep: SeedReport = {
    at: Date.now(),
    dir,
    missingFiles: [],
    youtube: { added: 0, updated: 0 },
    people: { added: 0, updated: 0, nameOnly: 0 },
    instagram: { added: 0, updated: 0 },
    skipped: [],
  };
  const read = (file: string) => {
    const f = join(dir, file);
    if (!existsSync(f)) {
      rep.missingFiles.push(file);
      return null;
    }
    return parseCsvObjects(readFileSync(f, "utf8"));
  };
  let rank = 0;

  const yt = read(FILES.youtube);
  if (yt) {
    for (const [i, o] of yt.entries()) {
      const line = i + 2;
      const r = mapYoutubeRow(o);
      if (!r.name && !r.handle && !r.ytId) continue;
      const skip = (reason: string) => void rep.skipped.push({ file: FILES.youtube, line, name: r.name, reason });
      if (r.notFound) { skip('channel is "Not found"'); continue; }
      if (/check with arpan/i.test(r.confidence ?? "")) { skip('marked "Check with Arpan"' + (r.note ? `: ${r.note}` : "")); continue; }
      if (!r.handle && !r.ytId) { skip("no handle or channel link"); continue; }
      const laneId = youtubeLane(r, map);
      if (!laneId) { skip(`no lane for category "${r.category ?? ""}" (pin it in data/lane-map.json)`); continue; }
      const key = (r.ytId ?? r.handle ?? r.name).toLowerCase();
      const c = await upsertCreator({ key, name: r.name, kind: "channel", laneId, popular: /^high$/i.test(r.confidence ?? ""), rank: rank++ });
      await upsertSource({ creatorId: c.id, platform: "youtube", handle: r.handle, externalId: r.ytId, file: FILES.youtube, line, category: r.category, confidence: r.confidence });
      rep.youtube[c.created ? "added" : "updated"]++;
    }
  }

  const people = read(FILES.people);
  if (people) {
    for (const [i, o] of people.entries()) {
      const line = i + 2;
      const r = mapPersonRow(o);
      if (!r.name) continue;
      const laneId = normalizeLane(r.lane) ?? categoryToLane(r.category) ?? (r.category ? map[r.category.toLowerCase()] : undefined) ?? null;
      if (!laneId) {
        rep.skipped.push({ file: FILES.people, line, name: r.name, reason: `no lane ("${r.lane ?? r.category ?? ""}")` });
        continue;
      }
      const hasRef = !!(r.handle || r.ytId);
      const key = hasRef ? (r.ytId ?? r.handle!).toLowerCase() : nameKey(r.name);
      const c = await upsertCreator({ key, name: r.name, kind: "person", laneId, popular: true, rank: rank++ });
      await upsertSource({ creatorId: c.id, platform: "youtube", handle: r.handle, externalId: r.ytId, file: FILES.people, line, category: r.category, confidence: hasRef ? null : ambiguous(r.covers) ? "ambiguous" : "name-only" });
      rep.people[c.created ? "added" : "updated"]++;
      if (!hasRef) rep.people.nameOnly++;
    }
  }

  const ig = read(FILES.instagram);
  if (ig) {
    for (const [i, o] of ig.entries()) {
      const line = i + 2;
      const r = mapInstagramRow(o);
      if (!r.name && !r.handle) continue;
      if (!r.handle) { rep.skipped.push({ file: FILES.instagram, line, name: r.name, reason: "no handle" }); continue; }
      const laneId = normalizeLane(r.lane) ?? null;
      // Instagram posts are not ingested yet, so these are never shown in the onboarding grid
      const c = await upsertCreator({ key: "ig:" + r.handle, name: r.name || r.handle, kind: "person", laneId, popular: false, rank: rank++ });
      await upsertSource({ creatorId: c.id, platform: "instagram", handle: r.handle, externalId: null, file: FILES.instagram, line, category: null, confidence: r.confidence });
      rep.instagram[c.created ? "added" : "updated"]++;
    }
  }

  await setMeta("seed-report", rep);
  await backfillTopicsFromSources();
  return rep;
}

export const lastSeedReport = () => getMeta<SeedReport>("seed-report");
