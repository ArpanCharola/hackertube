import { describe, expect, it } from "vitest";
import { clampWeight, freshness, HOUR, rankFeed, scoreOne, type Cand, type UserCtx } from "../src/lib/rank.ts";

const NOW = Date.UTC(2026, 11, 18, 12);
let n = 0;
const cand = (o: Partial<Cand> = {}): Cand => ({ id: ++n, creatorId: 1, laneId: "bars", format: "long", publishedAt: NOW - 2 * HOUR, popular: true, ...o });
const ctx = (o: Partial<UserCtx> = {}): UserCtx => ({ laneWeights: new Map([["bars", 1], ["build", 1]]), ticked: new Set(), seen: new Set(), ...o });

describe("score", () => {
  it("is lane_weight x tick x 1/(1+h/24) + discovery - seen", () => {
    const c = cand({ popular: false });
    expect(scoreOne(c, ctx(), NOW)).toBeCloseTo(1 / (1 + 2 / 24));
    expect(scoreOne(c, ctx({ ticked: new Set([1]) }), NOW)).toBeCloseTo(2 / (1 + 2 / 24));
    expect(scoreOne(c, ctx({ laneWeights: new Map([["bars", 3]]) }), NOW)).toBeCloseTo(3 / (1 + 2 / 24));
    expect(scoreOne(c, ctx({ seen: new Set([c.id]) }), NOW)).toBeLessThan(scoreOne(c, ctx(), NOW) - 0.5);
    expect(scoreOne(cand({ popular: true }), ctx(), NOW)).toBeGreaterThan(scoreOne(cand({ popular: false }), ctx(), NOW));
  });
  it("never reads views or likes: freshness depends on age only", () => {
    expect(freshness(0)).toBe(1);
    expect(freshness(24)).toBe(0.5);
  });
  it("clamps weights to 0.2..3", () => {
    expect(clampWeight(9)).toBe(3);
    expect(clampWeight(-1)).toBe(0.2);
  });
});

describe("rankFeed", () => {
  it("puts ticked creators first and keeps one slot in five for discovery", () => {
    const cands: Cand[] = [];
    for (let i = 0; i < 20; i++) cands.push(cand({ creatorId: 1 + (i % 5), publishedAt: NOW - (i + 1) * HOUR })); // ticked: creators 1-5
    for (let i = 0; i < 10; i++) cands.push(cand({ creatorId: 10 + (i % 5), publishedAt: NOW - (i + 1) * HOUR })); // popular, not ticked
    const out = rankFeed(cands, ctx({ ticked: new Set([1, 2, 3, 4, 5]) }), NOW);
    const first10 = out.slice(0, 10).map((r) => r.slot);
    expect(first10.filter((s) => s === "discovery").length).toBe(2);
    expect(first10[4]).toBe("discovery");
    expect(first10[9]).toBe("discovery");
  });
  it("allows at most 2 in a row per creator and 4 per lane", () => {
    const cands: Cand[] = [];
    for (let i = 0; i < 12; i++) cands.push(cand({ creatorId: 1, laneId: "bars", publishedAt: NOW - i * HOUR }));
    for (let i = 0; i < 12; i++) cands.push(cand({ creatorId: 2 + (i % 6), laneId: "build", publishedAt: NOW - (i + 30) * HOUR }));
    const out = rankFeed(cands, ctx(), NOW);
    let rc = 1, rl = 1;
    for (let i = 1; i < 16; i++) {
      rc = out[i].creatorId === out[i - 1].creatorId ? rc + 1 : 1;
      rl = out[i].laneId === out[i - 1].laneId ? rl + 1 : 1;
      expect(rc).toBeLessThanOrEqual(2);
      expect(rl).toBeLessThanOrEqual(4);
    }
  });
  it("still returns everything when the rules cannot all hold (one creator only)", () => {
    const cands = Array.from({ length: 6 }, (_, i) => cand({ creatorId: 1, publishedAt: NOW - i * HOUR }));
    expect(rankFeed(cands, ctx({ ticked: new Set([1]) }), NOW)).toHaveLength(6);
  });
  it("sinks seen videos", () => {
    const a = cand({ creatorId: 1, publishedAt: NOW - HOUR });
    const b = cand({ creatorId: 2, publishedAt: NOW - 10 * HOUR });
    expect(rankFeed([a, b], ctx({ seen: new Set([a.id]) }), NOW)[0].id).toBe(b.id);
  });
});

describe("variety and backfill", () => {
  it("spreads a thin pool over its creators instead of repeating one channel", () => {
    // creator 1 posts a lot and recently; creators 2..5 post once each, a bit older
    const cands = [
      ...Array.from({ length: 12 }, (_, i) => cand({ creatorId: 1, publishedAt: NOW - (1 + i) * HOUR })),
      ...[2, 3, 4, 5].map((c) => cand({ creatorId: c, publishedAt: NOW - 20 * HOUR })),
    ];
    const first8 = rankFeed(cands, ctx({ ticked: new Set([1, 2, 3, 4, 5]) }), NOW).slice(0, 8);
    expect(new Set(first8.map((r) => r.creatorId)).size).toBeGreaterThanOrEqual(5);
    expect(first8.filter((r) => r.creatorId === 1).length).toBeLessThanOrEqual(4);
  });
  it("a video's own relevance (a topic weight) replaces the lane lookup, and explore items rank below matches", () => {
    const match = cand({ creatorId: 2, rel: 1, laneId: "t:bhajan" });
    const fill = cand({ creatorId: 3, rel: 0.15, explore: true, laneId: "other", publishedAt: NOW - HOUR });
    expect(scoreOne(match, ctx(), NOW)).toBeGreaterThan(scoreOne(fill, ctx(), NOW));
    const ranked = rankFeed([fill, match], ctx(), NOW);
    expect(ranked[0].id).toBe(match.id);
    expect(ranked[1].slot).toBe("explore");
  });
  it("explore items never take a discovery slot from a matching popular creator", () => {
    const ticked = Array.from({ length: 6 }, (_, i) => cand({ creatorId: 1 + (i % 3), publishedAt: NOW - (i + 1) * HOUR }));
    const popularMatch = cand({ creatorId: 50, popular: true, publishedAt: NOW - 30 * HOUR });
    const exploreFresh = cand({ creatorId: 60, popular: true, explore: true, rel: 0.15, publishedAt: NOW - HOUR });
    const r = rankFeed([...ticked, popularMatch, exploreFresh], ctx({ ticked: new Set([1, 2, 3]) }), NOW);
    const slot5 = r[4];
    expect(slot5.id).toBe(popularMatch.id);
  });
});
