/**
 * Per-user ranking. Pure functions: no database, no clock.
 *
 *   score = lane_weight x (2 if ticked) x 1 / (1 + hours / 24) + discovery bonus - seen penalty
 *
 * Views and likes are never used (YouTube API policy): only age, the user's own picks and the user's own behaviour.
 * After scoring, the feed is assembled slot by slot so it stays varied:
 *   - about 1 slot in 5 is "discovery": a popular creator in the user's lanes that they have not ticked
 *   - at most 2 in a row from one creator, at most 4 in a row from one lane
 */

export const WEIGHT_MIN = 0.2;
export const WEIGHT_MAX = 3;
export const TICK_MULTIPLIER = 2;
export const DISCOVERY_BONUS = 0.1;
export const SEEN_PENALTY = 0.8;
export const MAX_RUN_CREATOR = 2;
export const MAX_RUN_LANE = 4;
export const DISCOVERY_EVERY = 5;

export const HOUR = 3_600_000;
export const clampWeight = (w: number) => Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, w));

/** Lane-weight nudges from what a user does. Hiding also mutes the creator for 7 days. */
/** Relevance given to a video that matches none of the user's lanes, topics or ticks: it only fills gaps. */
export const BACKFILL_WEIGHT = 0.15;

export const WEIGHT_DELTA = { watch_30s: 0.05, finish: 0.1, skip: -0.03, hide: -0.12 } as const;
export const MUTE_MS = 7 * 24 * HOUR;

export type Cand = {
  id: number;
  creatorId: number;
  laneId: string;
  format: "short" | "long";
  publishedAt: number;
  /** from a creator flagged popular in the catalogue */
  popular: boolean;
  /** how relevant this video is to the user (lane weight or topic weight, whichever is higher); left out = look up laneId */
  rel?: number;
  /** true when it matched none of the user's interests and is only here to fill out a thin feed */
  explore?: boolean;
};

export type UserCtx = {
  laneWeights: Map<string, number>;
  ticked: Set<number>;
  /** content ids this user has opened, skipped, finished or watched */
  seen: Set<number>;
};

export type Slot = "ticked" | "discovery" | "lane" | "explore";
export type Ranked = Cand & { score: number; slot: Slot };

export function freshness(ageHours: number): number {
  return 1 / (1 + Math.max(0, ageHours) / 24);
}

export function scoreOne(c: Cand, u: UserCtx, now: number): number {
  const ageH = (now - c.publishedAt) / HOUR;
  const w = c.rel ?? u.laneWeights.get(c.laneId) ?? 1;
  const ticked = u.ticked.has(c.creatorId);
  const bonus = !ticked && c.popular ? DISCOVERY_BONUS : 0;
  return w * (ticked ? TICK_MULTIPLIER : 1) * freshness(ageH) + bonus - (u.seen.has(c.id) ? SEEN_PENALTY : 0);
}

/** How hard a lane that already fills the feed is pulled back (0 = pure score order). */
export const LANE_SPREAD = 0.3;
/** The same idea per creator, so a thin pool is spread over everyone in it rather than one channel. */
export const CREATOR_SPREAD = 0.6;

export function rankFeed(cands: Cand[], u: UserCtx, now: number): Ranked[] {
  const scored = cands.map((c) => ({ ...c, score: scoreOne(c, u, now) })).sort((a, b) => b.score - a.score || b.publishedAt - a.publishedAt);
  const hasTicks = scored.some((c) => u.ticked.has(c.creatorId));
  const out: Ranked[] = [];
  const pool = scored.slice();
  const placed = new Map<string | null, number>();
  const placedCreator = new Map<number, number>();

  const run = (key: "creatorId" | "laneId", v: number | string) => {
    let n = 0;
    for (let i = out.length - 1; i >= 0 && out[i][key] === v; i--) n++;
    return n;
  };
  const allowed = (c: Cand, creatorCap: boolean, laneCap: boolean) =>
    (!creatorCap || run("creatorId", c.creatorId) < MAX_RUN_CREATOR) && (!laneCap || run("laneId", c.laneId) < MAX_RUN_LANE);

  while (pool.length) {
    const discoverySlot = hasTicks && out.length % DISCOVERY_EVERY === DISCOVERY_EVERY - 1;
    const isTicked = (c: Cand) => u.ticked.has(c.creatorId);
    // the kind of candidate this slot wants, then progressively looser rules until something fits
    // only the discovery slot forces a kind of video; elsewhere the 2x for ticked creators and the spreads decide
    const want = (c: Cand) => (hasTicks && discoverySlot ? !isTicked(c) && c.popular && !c.explore : true);
    const attempts: [(c: Cand) => boolean, boolean, boolean][] = [
      [want, true, true],
      [want, true, false],
      [() => true, true, true],
      [() => true, true, false],
      [() => true, false, false],
    ];
    let idx = -1;
    for (const [pred, cc, lc] of attempts) {
      // best by score, softened by how much of the feed this lane already fills, so a daily-uploading
      // lane can't crowd out the other lanes the user picked
      let best = -Infinity;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        if (!pred(c) || !allowed(c, cc, lc)) continue;
        const adj = c.score / (1 + LANE_SPREAD * (placed.get(c.laneId) ?? 0) + CREATOR_SPREAD * (placedCreator.get(c.creatorId) ?? 0));
        if (adj > best) { best = adj; idx = i; }
      }
      if (idx >= 0) break;
    }
    const [pick] = pool.splice(idx < 0 ? 0 : idx, 1);
    placed.set(pick.laneId, (placed.get(pick.laneId) ?? 0) + 1);
    placedCreator.set(pick.creatorId, (placedCreator.get(pick.creatorId) ?? 0) + 1);
    out.push({ ...pick, slot: pick.explore ? "explore" : !hasTicks ? "lane" : isTicked(pick) ? "ticked" : "discovery" });
  }
  return out;
}
