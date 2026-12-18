// npm run e2e -- <label>   (dev server must be running on :3000)
// Registers claude1..claude6@hackertube.test, onboards each with the agreed picks, uses the feed, screenshots,
// and writes docs/e2e-<label>.json with everything the review needs.
import { chromium, type Page, type Browser } from "@playwright/test";
import { createClient } from "@libsql/client";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

for (const f of [".env.local"]) for (const line of readFileSync(f, "utf8").split(/\r?\n/)) { const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]; }

const BASE = process.env.BASE_URL || "http://localhost:3000";
const label = process.argv[2] || "run";
const PASSWORD = "claude-test-pass-1";
const shots = `docs/shots/${label}`;
mkdirSync(shots, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TAP = 350; // a person doesn't tap at machine speed; this is a floor, not a human estimate

type Plan = { n: number; lanes: string[] | "all" | "skip"; ticks: number | "skip"; mobile?: boolean; quitOnCreators?: boolean };
const PLANS: Plan[] = [
  { n: 1, lanes: ["Bars", "Laughs"], ticks: 5 },
  { n: 2, lanes: ["Build", "Mindset"], ticks: 8 },
  { n: 3, lanes: ["Discipline", "Game day"], ticks: 1 },
  { n: 4, lanes: "all", ticks: 0 },
  { n: 5, lanes: "skip", ticks: "skip", mobile: true },
  { n: 6, lanes: ["Screen", "Laughs"], ticks: 4, quitOnCreators: true },
];

const db = createClient({ url: process.env.TURSO_DATABASE_URL || "file:local.db" });

async function wipeTestUsers() {
  const ids = (await db.execute("select id from user where email like 'claude%@hackertube.test'")).rows.map((r) => String(r.id));
  for (const id of ids) for (const t of ["watch_event", "user_creator", "user_lane", "session", "account", "user"]) await db.execute({ sql: `delete from ${t} where ${t === "user" ? "id" : "user_id"} = ?`, args: [id] });
}

async function launch(): Promise<Browser> {
  const exe = process.env.CHROME_PATH || `${process.env.USERPROFILE}/AppData/Local/ms-playwright/chromium-1228/chrome-win64/chrome.exe`;
  return chromium.launch({ executablePath: exe });
}

async function fresh(browser: Browser, mobile: boolean | undefined) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 860 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && !/favicon|ytimg|googlevideo|doubleclick|youtube\.com|Failed to load resource/.test(m.text()) && errors.push(m.text().slice(0, 200)));
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message.slice(0, 200)));
  return { ctx, page, errors };
}

async function pickLanes(page: Page, plan: Plan) {
  await page.waitForSelector(".ob-lanes");
  if (plan.lanes === "skip") {
    await page.getByRole("button", { name: "Skip", exact: true }).click();
    return 1;
  }
  const names = plan.lanes === "all" ? ["Bars", "Laughs", "Build", "Mindset", "Discipline", "Game day", "Screen"] : plan.lanes;
  for (const n of names) {
    await page.locator(".ob-lane", { has: page.locator(".ob-lane-t", { hasText: new RegExp(`^${n}$`) }) }).click();
    await sleep(TAP);
  }
  await page.getByRole("button", { name: "Continue" }).click();
  return names.length + 1;
}

async function pickCreators(page: Page, plan: Plan): Promise<{ ticked: string[]; tiles: Record<string, number>; taps: number }> {
  await page.waitForSelector(".ob-group, .ob-sub");
  const groups = page.locator(".ob-group");
  const tiles: Record<string, number> = {};
  const gc = await groups.count();
  for (let g = 0; g < gc; g++) tiles[(await groups.nth(g).locator("h3").innerText()).trim()] = await groups.nth(g).locator(".ob-creator").count();
  if (plan.ticks === "skip") {
    await page.getByRole("button", { name: "Skip", exact: true }).click();
    return { ticked: [], tiles, taps: 1 };
  }
  const ticked: string[] = [];
  for (let i = 0; ticked.length < plan.ticks && i < 12; i++) {
    for (let g = 0; g < gc && ticked.length < plan.ticks; g++) {
      const t = groups.nth(g).locator(".ob-creator").nth(i);
      if (await t.count()) {
        ticked.push((await t.locator(".ob-cn").innerText()).trim());
        await t.click();
        await sleep(TAP);
      }
    }
  }
  return { ticked, tiles, taps: ticked.length + 1 };
}

async function waitFeed(page: Page) {
  await page.waitForSelector(".band, .empty", { timeout: 30000 });
}

async function useFeed(page: Page, tag: string, mobile: boolean | undefined) {
  const out: Record<string, unknown> = {};
  const t0 = Date.now();
  await page.goto(BASE + "/");
  await waitFeed(page);
  out.feedLoadMs = Date.now() - t0;
  await sleep(800);
  await page.screenshot({ path: `${shots}/${tag}-feed.png` });

  const read = async () =>
    page.evaluate(() => {
      const cards = [...document.querySelectorAll(".band .big, .band .row-wrap, .grid .card, .short")];
      return cards.map((c) => ({
        title: (c.querySelector(".big-title, .row-title, .card-title")?.textContent ?? "").trim(),
        channel: (c.querySelector(".ch")?.textContent ?? c.querySelector(".big-meta span:last-child")?.textContent ?? c.querySelector(".row-meta")?.textContent ?? "").trim(),
        why: (c.querySelector(".why")?.textContent ?? "").trim(),
        short: c.classList.contains("short"),
      }));
    });
  const cards = await read();
  out.cardsOnScreen = cards.length;
  out.firstTitles = cards.slice(0, 8).map((c) => `${c.channel} | ${c.title.slice(0, 60)}`);
  out.heading = (await page.locator(".head h2").innerText()).trim();
  out.laneTabs = await page.locator(".lanes .lane span").allInnerTexts();

  // use it like a person: open one and bounce, open another and stay, skim down, hide one, reload
  const plays = page.locator("button.hit[aria-label^='Play']");
  const nPlay = await plays.count();
  out.playable = nPlay;
  if (nPlay >= 3) {
    await plays.nth(1).click();
    await page.waitForSelector(".dock");
    await sleep(2500);
    await page.getByRole("button", { name: "Close player" }).click(); // quick close = skip
    await sleep(500);
    await plays.nth(2).click();
    await page.waitForSelector(".dock");
    const watchMs = Number(process.env.WATCH_MS || 34000);
    await sleep(watchMs);
    await page.screenshot({ path: `${shots}/${tag}-playing.png` });
    await page.getByRole("button", { name: "Close player" }).click();
    await sleep(500);
  }
  await page.mouse.wheel(0, 1400);
  await sleep(900);
  await page.screenshot({ path: `${shots}/${tag}-scrolled.png` });
  await page.mouse.wheel(0, -4000);
  await sleep(500);

  // hide one
  const hides = page.locator(".grid .card .hide-btn");
  if (await hides.count()) {
    const card = page.locator(".grid .card").first();
    const title = (await card.locator(".card-title").innerText()).trim();
    const channel = (await card.locator(".ch").innerText()).trim();
    await card.hover();
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/hide")), card.locator(".hide-btn").click()]);
    await page.waitForSelector(".toast");
    out.hidden = { title: title.slice(0, 60), channel };
    await page.screenshot({ path: `${shots}/${tag}-hidden.png` });
    await page.reload();
    await waitFeed(page);
    const after = await read();
    out.hiddenGoneAfterReload = !after.some((c) => c.title === title);
    out.mutedCreatorGone = !after.some((c) => c.channel === channel);
  }
  await sleep(300);
  // second look: does a refresh reshuffle everything, and how repetitive is the first screen
  const again = await read();
  const byCh = new Map<string, number>();
  for (const c of again) byCh.set(c.channel, (byCh.get(c.channel) ?? 0) + 1);
  out.distinctChannelsOnScreen = byCh.size;
  out.maxFromOneChannel = Math.max(0, ...byCh.values());
  out.shortsOnScreen = again.filter((c) => c.short).length;
  out.reasonsShown = again.filter((c) => c.why).map((c) => c.why).slice(0, 6);
  // the lane tab
  const tabs = page.locator(".lanes .lane");
  if ((await tabs.count()) > 2) {
    await tabs.nth(1).click();
    await sleep(1200);
    out.firstLaneTab = { name: (await tabs.nth(1).innerText()).trim(), cards: (await read()).length };
    await page.screenshot({ path: `${shots}/${tag}-lane.png` });
    await tabs.nth(0).click();
    await sleep(600);
  }
  void mobile;
  return out;
}

async function feedApi(page: Page) {
  // the first 40 slots of this user's feed, straight from the API (same session cookie)
  return page.evaluate(async () => {
    const r = await (await fetch("/api/feed?limit=40", { cache: "no-store" })).json();
    return r as { total: number; items: { lane: string; creatorId: number; channel: string; format: string; reason: string; publishedAt: number }[]; lanes: { id: string; weight: number }[] };
  });
}

async function userStats(email: string, ticked: string[]) {
  const u = (await db.execute({ sql: "select id, onboard_step, onboarded_at from user where email = ?", args: [email] })).rows[0];
  const id = String(u.id);
  const lanes = (await db.execute({ sql: "select lane_id, weight from user_lane where user_id = ? order by weight desc", args: [id] })).rows.map((r) => `${r.lane_id}=${Number(r.weight).toFixed(2)}`);
  const ev = (await db.execute({ sql: "select type, count(*) n from watch_event where user_id = ? group by type", args: [id] })).rows.map((r) => `${r.type}:${r.n}`);
  const uc = (await db.execute({ sql: "select c.name, uc.ticked, uc.muted_until from user_creator uc join creator c on c.id = uc.creator_id where uc.user_id = ?", args: [id] })).rows.map((r) => `${r.name}${r.ticked ? "" : " (not ticked)"}${r.muted_until ? " muted" : ""}`);
  return { onboarded: !!u.onboarded_at, lanes, events: ev, creatorRows: uc, tickedWanted: ticked };
}

async function runUser(browser: Browser, plan: Plan) {
  const email = `claude${plan.n}@hackertube.test`;
  const tag = `claude${plan.n}`;
  let { ctx, page, errors } = await fresh(browser, plan.mobile);
  const r: Record<string, unknown> = { email, plan: { lanes: plan.lanes, ticks: plan.ticks, mobile: !!plan.mobile } };
  const t0 = Date.now();
  await page.goto(BASE + "/");
  r.redirectedTo = new URL(page.url()).pathname;
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.screenshot({ path: `${shots}/${tag}-1-signup.png` });
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForSelector(".ob-lanes");
  const tScreen2 = Date.now();
  await page.screenshot({ path: `${shots}/${tag}-2-lanes-empty.png` });
  const laneTaps = await pickLanes(page, plan);
  await page.screenshot({ path: `${shots}/${tag}-2-lanes.png` }).catch(() => {});
  const tScreen3 = Date.now();
  const cr = await pickCreators(page, plan);
  r.gridTiles = cr.tiles;
  r.ticked = cr.ticked;
  await page.screenshot({ path: `${shots}/${tag}-3-creators.png`, fullPage: true });

  if (plan.quitOnCreators) {
    // close the browser on screen 3 (picks are already saved), come back later and sign in
    r.quit = "closed the browser on screen 3 with picks ticked";
    await ctx.close();
    ({ ctx, page, errors } = await fresh(browser, plan.mobile));
    const tBack = Date.now();
    await page.goto(BASE + "/");
    r.afterQuitFirstPage = new URL(page.url()).pathname; // not signed in
    await page.goto(BASE + "/signin");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((u) => u.pathname !== "/signin");
    await page.waitForSelector(".ob-group, .ob-lanes, .band, .empty");
    r.resumedOn = (await page.locator(".ob-group").count()) ? "screen 3 (creators)" : (await page.locator(".ob-lanes").count()) ? "screen 2 (lanes)" : "feed";
    r.resumedTicksKept = await page.locator(".ob-creator[aria-pressed='true']").count();
    r.signBackInMs = Date.now() - tBack;
    await page.screenshot({ path: `${shots}/${tag}-3-resumed.png`, fullPage: true });
  }
  if (plan.ticks !== "skip") await page.getByRole("button", { name: "Show my feed", exact: true }).click();
  await waitFeed(page);
  r.onboardingMs = Date.now() - t0;
  r.onboardingBreakdown = { signup: tScreen2 - t0, lanes: tScreen3 - tScreen2 };
  r.onboardingTaps = { signup: 3, lanes: laneTaps, creators: cr.taps };

  Object.assign(r, { feed: await useFeed(page, tag, plan.mobile) });
  const api = await feedApi(page);
  const first = api.items.slice(0, 20);
  const lanes = new Map<string, number>();
  for (const i of first) lanes.set(i.lane, (lanes.get(i.lane) ?? 0) + 1);
  r.apiFirst20 = {
    total: api.total,
    laneMix: Object.fromEntries(lanes),
    distinctCreators: new Set(first.map((i) => i.creatorId)).size,
    youPickedShare: first.filter((i) => i.reason === "You picked this one").length,
    discoveryShare: first.filter((i) => i.reason.startsWith("Popular in")).length,
    shorts: first.filter((i) => i.format === "short").length,
    under24h: first.filter((i) => Date.now() - i.publishedAt < 86_400_000).length,
    olderThan14d: first.filter((i) => Date.now() - i.publishedAt > 14 * 86_400_000).length,
  };
  r.apiTotalAvailable = api.total;
  r.errors = errors.slice(0, 8);
  r.stats = await userStats(email, cr.ticked);
  await ctx.close();
  return r;
}

async function extras(browser: Browser) {
  const out: Record<string, unknown> = {};
  const { ctx, page } = await fresh(browser, false);
  const anon = await page.goto(BASE + "/");
  out.feedWhileSignedOutGoesTo = new URL(page.url()).pathname;
  out.feedApiSignedOut = (await page.evaluate(async () => (await fetch("/api/feed")).status)) as number;
  // make sure an account exists to fail against
  const hadOne = Number((await db.execute("select count(*) n from user where email='claude1@hackertube.test'")).rows[0].n);
  if (!hadOne) {
    await page.goto(BASE + "/onboarding");
    await page.getByLabel("Email").fill("claude1@hackertube.test");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForSelector(".ob-lanes");
    await ctx.clearCookies();
  }
  await page.goto(BASE + "/signin");
  await page.getByLabel("Email").fill("claude1@hackertube.test");
  await page.getByLabel("Password").fill("wrong-password-1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForSelector(".ob-err");
  out.wrongPassword = (await page.locator(".ob-err").innerText()).trim();
  await page.screenshot({ path: `${shots}/extra-wrong-password.png` });
  // short password and duplicate email on sign-up
  await page.goto(BASE + "/onboarding");
  await page.getByLabel("Email").fill("claude1@hackertube.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForSelector("em[role=alert]");
  out.duplicateEmail = (await page.locator("em[role=alert]").first().innerText()).trim();
  // sign out, then delete an account through the UI
  await page.goto(BASE + "/onboarding");
  await page.getByLabel("Email").fill("claude-del@hackertube.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForSelector(".ob-lanes");
  await page.locator(".ob-lane", { hasText: "Bars" }).click();
  await page.locator(".ob-lane", { hasText: "Build" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForSelector(".ob-group");
  await page.getByRole("button", { name: "Show my feed", exact: true }).click();
  await waitFeed(page);
  await page.getByRole("button", { name: "Delete account" }).click();
  await page.getByLabel("Confirm with your password").fill(PASSWORD);
  await page.screenshot({ path: `${shots}/extra-delete.png` });
  await page.getByRole("button", { name: "Delete account" }).last().click();
  await page.waitForURL(/onboarding/);
  const left = (await db.execute("select (select count(*) from user where email='claude-del@hackertube.test') u, (select count(*) from user_lane where user_id not in (select id from user)) l, (select count(*) from watch_event where user_id not in (select id from user)) w")).rows[0];
  out.deleteAccount = { userRowsLeft: Number(left.u), orphanLaneRows: Number(left.l), orphanEvents: Number(left.w) };
  void anon;
  await ctx.close();
  return out;
}

const browser = await launch();
if (!process.env.SKIP_USERS) await wipeTestUsers();
await db.execute("delete from user where email = 'claude-del@hackertube.test'");
const results: Record<string, unknown>[] = [];
const ONLY = process.env.ONLY?.split(",").map(Number);
for (const plan of PLANS.filter((p) => !process.env.SKIP_USERS && (!ONLY || ONLY.includes(p.n))).filter((p) => !ONLY || ONLY.includes(p.n))) {
  console.log(`claude${plan.n} ...`);
  try {
    results.push(await runUser(browser, plan));
  } catch (e) {
    console.error(`claude${plan.n} FAILED:`, (e as Error).message.split("\n")[0]);
    results.push({ email: `claude${plan.n}@hackertube.test`, failed: (e as Error).message.split("\n")[0] });
  }
}
let extra: unknown = null;
try {
  extra = await extras(browser);
} catch (e) {
  extra = { failed: (e as Error).message.split("\n")[0] };
}
await browser.close();
writeFileSync(`docs/e2e-${label}.json`, JSON.stringify({ label, at: new Date().toISOString(), results, extra }, null, 2));
console.log(`wrote docs/e2e-${label}.json`);
process.exit(0);
