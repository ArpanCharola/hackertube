import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { useTempDb } from "./helpers.ts";
import { db, schema } from "../src/db/index.ts";
import { readFileSync } from "node:fs";
import { seedFromCsv } from "../src/lib/seed.ts";
import { setSourceResolved, upsertVideo, youtubeSources } from "../src/lib/catalog.ts";
import { loadPersonas, parsePersonaCsv } from "../src/lib/testusers.ts";
import { slugTopic, topicsFromCategory, creatorsForTopic, suggestTopics } from "../src/lib/topics.ts";
import { getFeed } from "../src/lib/feed.ts";
import { hideVideo } from "../src/lib/user-data.ts";

let cleanup: () => void;
const now = Date.now();
const HOUR = 3_600_000;

beforeAll(async () => {
  cleanup = useTempDb();
  await seedFromCsv("tests/fixtures");
});
afterAll(() => cleanup());

describe("topics", () => {
  it("slugs any script and splits categories", () => {
    expect(slugTopic(" Formula 1 ")).toBe("formula-1");
    expect(slugTopic("भजन")).toBe("भजन");
    expect(topicsFromCategory("Devotional/Bhajan")).toEqual(["Devotional", "Bhajan"]);
    expect(topicsFromCategory("Not found")).toEqual([]);
  });
});

describe("persona loader", () => {
  it("creates users, follows, lanes and topics, skipping unconfirmed rows", async () => {
    const rows = parsePersonaCsv(readFileSync("tests/fixtures/test-users.csv", "utf8"));
    expect(rows).toHaveLength(7);
    const d = await db();
    const rep = await loadPersonas(rows, {
      file: "test-users/x.csv",
      createUser: async (email) => {
        const id = `u-${email}`;
        await d.insert(schema.user).values({ id, name: id, email }).onConflictDoNothing();
        return id;
      },
    });
    const c7 = rep.users.find((u) => u.email.startsWith("claude7"))!;
    expect(c7.follows).toBe(4); // wrong one is unconfirmed; the instagram creator is followed too
    expect(c7.skipped.join()).toMatch(/Wrong One/);
    expect(c7.lanes).toEqual(["Bars"]);
    expect(c7.topics).toContain("Bhajan");
    const c8 = rep.users.find((u) => u.email.startsWith("claude8"))!;
    expect(c8.topics).toContain("Conspiracy");
    // the same file twice does not duplicate anything
    const again = await loadPersonas(rows, { file: "test-users/x.csv", createUser: async (e) => `u-${e}` });
    expect(again.users[0].follows).toBe(4);
    expect((await d.select().from(schema.userCreator).where(eq(schema.userCreator.userId, "u-claude7@hackertube.test"))).length).toBe(4);
  });

  it("a topic-only interest finds creators and gets a feed, with a hide that is gentle", async () => {
    const d = await db();
    const bhajan = (await youtubeSources()).filter((s) => s.handle === "@bhajanclub" || s.handle === "@templesongs");
    expect(bhajan).toHaveLength(2);
    for (const [i, s] of bhajan.entries()) {
      await setSourceResolved(s, { ytId: "UC" + String(90 + i).padStart(22, "0"), name: s.name, handle: s.handle, uploadsPlaylist: null, avatar: null });
      for (let n = 0; n < 4; n++) await upsertVideo(s, { ytId: `bh${i}${String(n).padStart(8, "0")}`, title: `${s.name} ${n}`, thumb: null, publishedAt: now - (n + 1) * HOUR, durationS: 400 }, "poll");
    }
    const found = await creatorsForTopic("bhajan", "Bhajan");
    expect(found.map((c) => c.name).sort()).toEqual(["Bhajan Club", "Temple Songs"]);
    expect((await suggestTopics()).map((t) => t.id)).toContain("bhajan");

    await d.insert(schema.user).values({ id: "topic-only", name: "t", email: "topic-only@x.test" });
    await d.insert(schema.userTopic).values([{ userId: "topic-only", topicId: "bhajan", weight: 1 }]);
    const feed = await getFeed("topic-only", {});
    expect(feed.lanes.map((l) => l.id)).toContain("t:bhajan");
    const mine = feed.items.filter((i) => i.channel === "Bhajan Club" || i.channel === "Temple Songs");
    expect(mine.length).toBeGreaterThanOrEqual(8);
    expect(feed.items[0].channel).toMatch(/Bhajan Club|Temple Songs/); // matching videos lead; others only backfill
    const tab = await getFeed("topic-only", { lane: "t:bhajan" });
    expect(tab.items.every((i) => /Bhajan Club|Temple Songs/.test(i.channel))).toBe(true);
    // a hide is a small step, not a cliff
    const first = feed.items[0];
    await hideVideo("topic-only", { id: first.id, creatorId: first.creatorId, laneId: first.lane });
    const w = (await d.select().from(schema.userTopic).where(eq(schema.userTopic.userId, "topic-only")))[0].weight;
    expect(w).toBeGreaterThan(0.85);
  });

  it("tops up a thin pool with other recent videos, labelled", async () => {
    const d = await db();
    await d.insert(schema.user).values({ id: "thin", name: "t", email: "thin@x.test" });
    await d.insert(schema.userTopic).values([{ userId: "thin", topicId: "bhajan", weight: 1 }]);
    const src = (await youtubeSources()).find((s) => s.handle === "@fixturerapper")!;
    await setSourceResolved(src, { ytId: "UC" + "7".repeat(22), name: src.name, handle: src.handle, uploadsPlaylist: null, avatar: null });
    await upsertVideo(src, { ytId: "rap00000001", title: "rap", thumb: null, publishedAt: now - HOUR, durationS: 300 }, "poll");
    const feed = await getFeed("thin", {});
    const rap = feed.items.find((i) => i.ytId === "rap00000001");
    expect(rap?.reason === "More to explore" || rap?.reason === "").toBe(true);
    expect(feed.items.length).toBeGreaterThan(8);
  });
});
