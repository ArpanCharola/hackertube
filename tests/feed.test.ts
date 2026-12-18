import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useTempDb } from "./helpers.ts";
import { db, schema } from "../src/db/index.ts";
import { seedFromCsv } from "../src/lib/seed.ts";
import { deleteOldContent, setSourceResolved, upsertVideo, youtubeSources, RETENTION_MS } from "../src/lib/catalog.ts";
import { getFeed, countNew } from "../src/lib/feed.ts";
import { deleteUserData } from "../src/lib/auth.ts";
import { hideVideo, recordWatch, setLane, setTick, skipLanes, unhideVideo, userLaneRows, creatorGrid } from "../src/lib/user-data.ts";
import { eq } from "drizzle-orm";

let cleanup: () => void;
const now = Date.now();
const HOUR = 3_600_000;
const uid = (n: string) => `user-${n}`;

async function user(id: string) {
  const d = await db();
  await d.insert(schema.user).values({ id, name: id, email: `${id}@x.test` });
  return id;
}
async function vid(handle: string, n: number, ageH: number, dur = 600) {
  const src = (await youtubeSources()).find((s) => s.handle === handle)!;
  await upsertVideo(src, { ytId: `${handle.slice(-4)}${String(n).padStart(7, "0")}`, title: `${handle} #${n}`, thumb: null, publishedAt: now - ageH * HOUR, durationS: dur }, "poll");
}

beforeAll(async () => {
  cleanup = useTempDb();
  process.env.DATA_DIR = "tests/fixtures";
  await seedFromCsv("tests/fixtures");
  for (const [i, s] of (await youtubeSources()).entries()) await setSourceResolved(s, { ytId: "UC" + String(i).padStart(22, "0"), name: s.name, handle: s.handle, uploadsPlaylist: null, avatar: null });
  for (let i = 0; i < 6; i++) {
    await vid("@fixturerapper", i, 2 + i);
    await vid("@fixturefunny", i, 3 + i);
    await vid("@fixturegym", i, 4 + i);
  }
});
afterAll(() => cleanup());

describe("seed", () => {
  it("skips Not found and Check with Arpan rows and reports them", async () => {
    const rep = await seedFromCsv("tests/fixtures");
    const reasons = rep.skipped.map((s) => `${s.name}:${s.reason}`).join("|");
    expect(reasons).toMatch(/Gone:channel is "Not found"/);
    expect(reasons).toMatch(/Maybe Channel:marked "Check with Arpan"/);
    expect(reasons).toMatch(/Odd One:no lane for category "General"/);
    expect(rep.skipped.find((s) => s.name === "Fixture Rapper")).toBeUndefined();
  });
  it("maps categories to lanes and never duplicates on a re-run", async () => {
    const d = await db();
    const rows = await d.select().from(schema.creator);
    const lane = (name: string) => rows.find((r) => r.name === name)?.laneId;
    expect(lane("Fixture Rapper")).toBe("bars");
    expect(lane("Fixture Funny")).toBe("laughs");
    expect(lane("Fixture Gym Official")).toBe("discipline");
    const before = rows.length;
    await seedFromCsv("tests/fixtures");
    expect((await d.select().from(schema.creator)).length).toBe(before);
  });
  it("lists people with no handle as name-only", async () => {
    const d = await db();
    const src = await d.select().from(schema.creatorSource).where(eq(schema.creatorSource.confidence, "name-only"));
    expect(src.length).toBe(1);
  });
});

describe("per-user feed", () => {
  it("shows only the user's lanes and different users get different feeds", async () => {
    const a = await user("a"), b = await user("b");
    await setLane(a, "bars", true); await setLane(a, "laughs", true);
    await setLane(b, "discipline", true); await setLane(b, "laughs", true);
    const fa = await getFeed(a, {}), fb = await getFeed(b, {});
    expect(new Set(fa.items.filter((i) => !i.explore).map((i) => i.lane))).toEqual(new Set(["bars", "laughs"]));
    expect(new Set(fb.items.filter((i) => !i.explore).map((i) => i.lane))).toEqual(new Set(["discipline", "laughs"]));
    expect(fa.items.map((i) => i.ytId)).not.toEqual(fb.items.map((i) => i.ytId));
  });
  it("a ticked creator comes first", async () => {
    const c = await user("c");
    await setLane(c, "bars", true); await setLane(c, "laughs", true);
    const funny = (await youtubeSources()).find((s) => s.handle === "@fixturefunny")!;
    await setTick(c, funny.creatorId, true);
    const f = await getFeed(c, { limit: 5 });
    expect(f.items.slice(0, 4).filter((i) => i.creatorId === funny.creatorId).length).toBeGreaterThanOrEqual(2);
    expect(f.items[0].creatorId).toBe(funny.creatorId);
  });
  it("skipping lanes gives every lane weight 0.5", async () => {
    const e = await user("e");
    await skipLanes(e);
    const rows = await userLaneRows(e);
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.weight === 0.5)).toBe(true);
  });
  it("watch events nudge lane weight once each; hide mutes the creator for 7 days and can be undone", async () => {
    const f = await user("f");
    await setLane(f, "bars", true); await setLane(f, "laughs", true);
    const feed = await getFeed(f, { lane: "bars" });
    const item = feed.items[0];
    const c = { id: item.id, creatorId: item.creatorId, laneId: item.lane };
    await recordWatch(f, c, "watch_30s"); await recordWatch(f, c, "watch_30s");
    await recordWatch(f, c, "finish");
    const w = async () => (await userLaneRows(f)).find((r) => r.laneId === "bars")!.weight;
    expect(await w()).toBeCloseTo(1.15);
    await hideVideo(f, c);
    expect(await w()).toBeCloseTo(1.03);
    const after = await getFeed(f, {});
    expect(after.items.some((i) => i.creatorId === item.creatorId)).toBe(false);
    await unhideVideo(f, c);
    expect(await w()).toBeCloseTo(1.15);
    expect((await getFeed(f, {})).items.some((i) => i.creatorId === item.creatorId)).toBe(true);
  });
  it("keeps weights inside 0.2..3", async () => {
    const g = await user("g");
    await setLane(g, "bars", true);
    for (let i = 0; i < 40; i++) {
      const d = await db();
      await d.insert(schema.watchEvent).values({ userId: g, contentId: 1, creatorId: 1, laneId: "bars", type: "open" });
    }
    const { nudgeLane } = await import("../src/lib/user-data.ts");
    for (let i = 0; i < 80; i++) await nudgeLane(g, "bars", 0.1);
    expect((await userLaneRows(g))[0].weight).toBe(3);
    for (let i = 0; i < 80; i++) await nudgeLane(g, "bars", -0.1);
    expect((await userLaneRows(g))[0].weight).toBe(0.2);
  });
  it("counts videos that arrived after the feed was made", async () => {
    const h = await user("h");
    await setLane(h, "bars", true); await setLane(h, "laughs", true);
    const since = Date.now();
    expect(await countNew(h, since)).toBe(0);
    await new Promise((r) => setTimeout(r, 5));
    await vid("@fixturerapper", 99, 0.1);
    expect(await countNew(h, since)).toBe(1);
  });
  it("the creator grid lists lane creators, active ones first", async () => {
    const i = await user("i");
    const grid = await creatorGrid(i, ["bars", "laughs"]);
    expect(grid.map((l) => l.id)).toEqual(["bars", "laughs"]);
    expect(grid[0].creators[0].name).toBe("Fixture Rapper");
  });
});

describe("cleanup and account deletion", () => {
  it("drops videos older than 30 days and ignores them at ingest", async () => {
    const src = (await youtubeSources())[0];
    const old = await upsertVideo(src, { ytId: "oldoldold01", title: "old", thumb: null, publishedAt: now - RETENTION_MS - HOUR, durationS: 60 }, "poll");
    expect(old.inserted).toBe(false);
    const d = await db();
    await d.insert(schema.contentItem).values({ platform: "youtube", externalId: "oldoldold02", creatorId: src.creatorId, laneId: src.laneId, title: "old2", publishedAt: new Date(now - RETENTION_MS - HOUR), format: "long", detectedAt: new Date(), via: "poll" });
    expect(await deleteOldContent(now)).toBe(1);
  });
  it("delete-account removes everything the user owns", async () => {
    const z = await user("z");
    await setLane(z, "bars", true);
    const item = (await getFeed(z, {})).items[0];
    await recordWatch(z, { id: item.id, creatorId: item.creatorId, laneId: item.lane }, "open");
    await deleteUserData(z);
    const d = await db();
    await d.delete(schema.user).where(eq(schema.user.id, z));
    for (const t of [schema.userLane, schema.userCreator, schema.watchEvent]) expect((await d.select().from(t).where(eq(t.userId, z))).length).toBe(0);
  });
});
