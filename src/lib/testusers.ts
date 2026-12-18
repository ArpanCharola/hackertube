import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { parseCsvObjects, extractRef } from "./csv.ts";
import { categoryToLane, laneLabel, normalizeLane, type LaneId } from "./lanes.ts";
import { ensureCreator, follow } from "./follow.ts";
import { slugTopic, topicsFromCategory, upsertTopic } from "./topics.ts";
import { finishOnboarding } from "./user-data.ts";

const { user, userLane, userTopic } = schema;

export type PersonaRow = { user: string; platform: "youtube" | "instagram"; name: string; ref: string; url: string; category: string; lane: string; confirmed: string; line: number };

const NOT_CONFIRMED = /^(no|n|false|0|unconfirmed|unverified|not found|wrong|check.*|maybe|unsure|\?)$/i;
const first = (o: Record<string, string>, keys: string[]) => keys.map((k) => o[k]).find((v) => v) ?? "";

/** Columns: user, platform, creator name, handle/channel id, URL, category, lane, confirmed. Header spelling is forgiving. */
export function parsePersonaCsv(text: string): PersonaRow[] {
  return parseCsvObjects(text).map((o, i) => ({
    user: first(o, ["user", "persona", "username"]),
    platform: /insta|^ig$/i.test(first(o, ["platform", "network"])) ? ("instagram" as const) : ("youtube" as const),
    name: first(o, ["creator_name", "creator", "name"]),
    ref: first(o, ["handle_channel_id", "handle_channelid", "handle_or_channel_id", "handle", "channel_id"]),
    url: first(o, ["url", "link"]),
    category: first(o, ["category"]),
    lane: first(o, ["lane"]),
    confirmed: first(o, ["confirmed", "confirmation", "verified"]),
    line: i + 2,
  })).filter((r) => r.user && (r.name || r.ref || r.url));
}

function igHandle(r: PersonaRow): string | null {
  const v = r.url.match(/instagram\.com\/([\w.]{2,30})/i)?.[1] ?? r.ref.replace(/^@/, "");
  return /^[\w.]{2,30}$/.test(v) ? v.toLowerCase() : null;
}

export type PersonaReport = { users: { email: string; follows: number; lanes: string[]; topics: string[]; skipped: string[] }[]; creators: number };

/**
 * Create each persona (account, lanes, topics, follows) from the rows. No network: handles are resolved afterwards by
 * the normal resolve + backfill jobs. `createUser` returns the new user's id (or the existing one's).
 */
export async function loadPersonas(rows: PersonaRow[], opts: { file: string; domain?: string; createUser: (email: string, name: string) => Promise<string> }): Promise<PersonaReport> {
  const d = await db();
  const byUser = new Map<string, PersonaRow[]>();
  for (const r of rows) byUser.set(r.user.toLowerCase(), [...(byUser.get(r.user.toLowerCase()) ?? []), r]);
  const report: PersonaReport = { users: [], creators: 0 };
  for (const [name, list] of byUser) {
    const email = name.includes("@") ? name : `${name}@${opts.domain ?? "hackertube.test"}`;
    const userId = await opts.createUser(email, name.split("@")[0]);
    const laneCount = new Map<LaneId, number>();
    const topicCount = new Map<string, { label: string; n: number }>();
    const skipped: string[] = [];
    let follows = 0;
    for (const r of list) {
      if (r.confirmed && NOT_CONFIRMED.test(r.confirmed.trim())) {
        skipped.push(`${r.name || r.ref} (unconfirmed)`);
        continue;
      }
      const lane = normalizeLane(r.lane) ?? categoryToLane(r.category);
      const labels = topicsFromCategory(r.category);
      // a lane column that is not one of the seven lanes is itself an interest
      if (r.lane && !normalizeLane(r.lane)) labels.push(...topicsFromCategory(r.lane));
      let id: number;
      if (r.platform === "instagram") {
        const handle = igHandle(r);
        if (!handle) {
          skipped.push(`${r.name || r.url} (no instagram handle)`);
          continue;
        }
        id = await ensureCreator({ platform: "instagram", name: r.name || handle, handle, category: r.category, laneId: lane, topics: labels, file: opts.file, line: r.line });
      } else {
        const ref = extractRef(r.ref || r.url);
        const ref2 = ref.handle || ref.ytId ? ref : extractRef(r.url);
        if (!ref2.handle && !ref2.ytId) {
          skipped.push(`${r.name || r.ref} (no handle or channel id)`);
          continue;
        }
        id = await ensureCreator({ platform: "youtube", name: r.name || ref2.handle || "", handle: ref2.handle, ytId: ref2.ytId, category: r.category, laneId: lane, topics: labels, file: opts.file, line: r.line });
      }
      await follow(userId, id);
      follows++;
      report.creators++;
      if (lane) laneCount.set(lane, (laneCount.get(lane) ?? 0) + 1);
      else
        for (const l of labels) {
          const slug = slugTopic(l);
          topicCount.set(slug, { label: l, n: (topicCount.get(slug)?.n ?? 0) + 1 });
        }
    }
    // the persona's interests: every lane they follow someone in, and their most common topics outside the lanes
    for (const l of laneCount.keys()) await d.insert(userLane).values({ userId, laneId: l, weight: 1 }).onConflictDoNothing();
    const topics = [...topicCount.values()].sort((a, b) => b.n - a.n).slice(0, 8);
    for (const t of topics) {
      const row = await upsertTopic(t.label);
      if (row) await d.insert(userTopic).values({ userId, topicId: row.id, weight: 1 }).onConflictDoNothing();
    }
    await finishOnboarding(userId);
    report.users.push({ email, follows, lanes: [...laneCount.keys()].map(laneLabel), topics: topics.map((t) => t.label), skipped });
  }
  return report;
}

/** The server-side sign-up, used by the script (idempotent: an existing email keeps its account). */
export async function createUserViaAuth(email: string, name: string, password: string): Promise<string> {
  const d = await db();
  const have = (await d.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1))[0];
  if (have) return have.id;
  const { auth } = await import("./auth.ts");
  const r = await auth.api.signUpEmail({ body: { email, password, name } });
  return r.user.id;
}
