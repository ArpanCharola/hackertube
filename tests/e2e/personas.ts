// node tests/e2e/personas.ts <label> [emailPrefix]   (dev server on :3000; users already created by `npm run load-users`)
// Signs each persona in through the real UI, uses the feed, measures it and screenshots it.
import { chromium, type Page } from "@playwright/test";
import { createClient } from "@libsql/client";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) { const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]; }
const BASE = process.env.BASE_URL || "http://localhost:3000";
const label = process.argv[2] || "personas";
const prefix = process.argv[3] || "claude";
const PASSWORD = process.env.TEST_USER_PASSWORD || "claude-test-pass-1";
const shots = `docs/shots/${label}`;
mkdirSync(shots, { recursive: true });
const db = createClient({ url: process.env.TURSO_DATABASE_URL || "file:local.db" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Item = { id: number; ytId: string; creatorId: number; channel: string; lane: string | null; format: string; reason: string; explore: boolean; publishedAt: number; title: string };
const api = (page: Page, q: string) => page.evaluate(async (q) => (await (await fetch("/api/feed?" + q, { cache: "no-store" })).json()) as { total: number; items: Item[]; lanes: { id: string; label: string; weight: number; kind: string }[] }, q);

const emails = (await db.execute({ sql: "select email from user where email like ? order by length(email), email", args: [`${prefix}%@hackertube.test`] })).rows.map((r) => String(r.email));
const browser = await chromium.launch({ executablePath: `${process.env.USERPROFILE}/AppData/Local/ms-playwright/chromium-1228/chrome-win64/chrome.exe` });
const out: Record<string, unknown>[] = [];
for (const email of emails) {
  const tag = email.split("@")[0];
  // start every run from the same place: nobody is still muted or hiding things from an earlier run
  await db.execute({ sql: "update user_creator set muted_until = null where user_id = (select id from user where email = ?)", args: [email] });
  await db.execute({ sql: "delete from watch_event where type = 'hide' and user_id = (select id from user where email = ?)", args: [email] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && !/favicon|ytimg|googlevideo|youtube\.com|Failed to load resource/.test(m.text()) && errors.push(m.text().slice(0, 160)));
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message.slice(0, 160)));
  const r: Record<string, unknown> = { email };
  try {
    const t0 = Date.now();
    await page.goto(BASE + "/signin");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForSelector(".band, .empty", { timeout: 30000 });
    r.signInToFeedMs = Date.now() - t0;
    await sleep(700);
    await page.screenshot({ path: `${shots}/${tag}-feed.png` });
    const first = await api(page, "limit=40");
    const top = first.items.slice(0, 24);
    const per = new Map<number, number>();
    for (const i of top) per.set(i.creatorId, (per.get(i.creatorId) ?? 0) + 1);
    const lanes = new Map<string, number>();
    for (const i of top) lanes.set(i.lane ?? "(none)", (lanes.get(i.lane ?? "(none)") ?? 0) + 1);
    Object.assign(r, {
      total: first.total,
      tabs: first.lanes.map((l) => `${l.label}${l.kind === "topic" ? "*" : ""}:${l.weight.toFixed(2)}`),
      first24: { creators: per.size, maxFromOne: Math.max(0, ...per.values()), laneMix: Object.fromEntries(lanes), explore: top.filter((i) => i.explore).length, shorts: top.filter((i) => i.format === "short").length, under48h: top.filter((i) => Date.now() - i.publishedAt < 48 * 3_600_000).length },
      sample: top.slice(0, 6).map((i) => `${i.channel} | ${i.title.slice(0, 50)}${i.explore ? " [explore]" : ""}`),
    });
    // act: hide one, reload, open a tab
    const card = page.locator(".grid .card, .big").first();
    const hides = page.locator(".grid .card .hide-btn");
    if (await hides.count()) {
      const c = page.locator(".grid .card").first();
      const ch = (await c.locator(".ch").innerText()).trim();
      await c.hover();
      await Promise.all([page.waitForResponse((x) => x.url().includes("/api/hide")), c.locator(".hide-btn").click()]);
      const w0 = (await db.execute({ sql: "select weight from user_lane where user_id=(select id from user where email=?) order by weight desc limit 1", args: [email] })).rows[0];
      await page.reload();
      await page.waitForSelector(".band, .empty");
      r.hid = { channel: ch, topLaneWeightAfter: w0 ? Number(w0.weight) : null };
      const after = await api(page, "limit=40");
      r.stillThereAfterHide = after.items.some((i) => i.channel === ch);
    }
    void card;
    const tabs = page.locator(".lanes .lane");
    const nt = await tabs.count();
    if (nt > 1) {
      await tabs.nth(Math.min(nt - 1, 2)).click();
      await sleep(900);
      const empties = await page.locator(".empty").count();
      r.lastTab = { name: (await tabs.nth(Math.min(nt - 1, 2)).innerText()).trim().replace(/\s+/g, " "), empty: empties > 0, cards: await page.locator(".band .big, .grid .card, .short, .row-wrap").count() };
      await page.screenshot({ path: `${shots}/${tag}-tab.png` });
    }
  } catch (e) {
    r.failed = (e as Error).message.split("\n")[0];
  }
  r.errors = errors.slice(0, 5);
  out.push(r);
  await ctx.close();
  console.log(tag, r.failed ?? "ok");
}
await browser.close();
writeFileSync(`docs/e2e-${label}.json`, JSON.stringify({ label, at: new Date().toISOString(), out }, null, 2));
process.exit(0);
