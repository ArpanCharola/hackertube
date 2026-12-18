import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useTempDb } from "./helpers.ts";
import { db, schema } from "../src/db/index.ts";
import { seedFromCsv } from "../src/lib/seed.ts";
import { setSourceResolved, youtubeSources } from "../src/lib/catalog.ts";
import { GET, POST } from "../src/app/api/websub/route.ts";
import { eq } from "drizzle-orm";

let cleanup: () => void;
const CH = "UCabcdefghijklmnopqrstuv";
const topic = `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${CH}`;
const atom = (id: string, published: string) => `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><entry><yt:videoId>${id}</yt:videoId><yt:channelId>${CH}</yt:channelId><title>Pushed &amp; new</title><published>${published}</published><updated>${published}</updated></entry></feed>`;
const sign = (body: string, secret = "hook-secret") => "sha1=" + createHmac("sha1", secret).update(body).digest("hex");

beforeAll(async () => {
  cleanup = useTempDb();
  delete process.env.YOUTUBE_API_KEY; // no network in tests
  process.env.WEBSUB_SECRET = "hook-secret";
  await seedFromCsv("tests/fixtures");
  const s = (await youtubeSources()).find((x) => x.handle === "@fixturerapper")!;
  await setSourceResolved(s, { ytId: CH, name: s.name, handle: s.handle, uploadsPlaylist: null, avatar: null });
});
afterAll(() => cleanup());

describe("/api/websub", () => {
  it("echoes the challenge only for followed topics, and records the lease", async () => {
    const ok = await GET(new Request(`http://x/api/websub?hub.mode=subscribe&hub.topic=${encodeURIComponent(topic)}&hub.challenge=abc123&hub.lease_seconds=432000`));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("abc123");
    const d = await db();
    const sub = (await d.select().from(schema.websubSubscription).where(eq(schema.websubSubscription.channelId, CH)))[0];
    expect(sub.status).toBe("active");
    expect(sub.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 4 * 86_400_000);
    const unknown = await GET(new Request(`http://x/api/websub?hub.mode=subscribe&hub.topic=${encodeURIComponent("https://www.youtube.com/xml/feeds/videos.xml?channel_id=UCnope")}&hub.challenge=zzz`));
    expect(unknown.status).toBe(404);
  });
  it("rejects a bad or missing signature and stores nothing", async () => {
    const body = atom("pushedvid01", new Date().toISOString());
    expect((await POST(new Request("http://x/api/websub", { method: "POST", body }))).status).toBe(401);
    expect((await POST(new Request("http://x/api/websub", { method: "POST", body, headers: { "x-hub-signature": sign(body, "wrong") } }))).status).toBe(401);
    const d = await db();
    expect((await d.select().from(schema.contentItem)).length).toBe(0);
  });
  it("upserts a signed push once, even if the hub repeats it", async () => {
    const body = atom("pushedvid01", new Date().toISOString());
    for (let i = 0; i < 2; i++) expect((await POST(new Request("http://x/api/websub", { method: "POST", body, headers: { "x-hub-signature": sign(body) } }))).status).toBe(204);
    const d = await db();
    const rows = await d.select().from(schema.contentItem);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ externalId: "pushedvid01", title: "Pushed & new", laneId: "bars", via: "websub" });
  });
});
