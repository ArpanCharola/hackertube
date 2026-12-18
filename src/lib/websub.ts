import { createHmac, timingSafeEqual } from "node:crypto";
import { markSubscriptionRequested, recordLease, resolvedSources, subscriptionMap, topicFor } from "./catalog.ts";

export const HUB = "https://pubsubhubbub.appspot.com/subscribe";
export const LEASE_SECONDS = 432_000; // 5 days; renewed daily by /api/cron/daily

export { recordLease, topicFor };

export function ytIdFromTopic(topic: string): string | null {
  try {
    return new URL(topic).searchParams.get("channel_id");
  } catch {
    return null;
  }
}

/** Verify X-Hub-Signature (sha1= or sha256=) against the raw body. Constant-time. */
export function verifySignature(secret: string, rawBody: string, header: string | null): boolean {
  if (!header) return false;
  const [algo, sig] = header.split("=");
  if ((algo !== "sha1" && algo !== "sha256") || !sig) return false;
  const expected = createHmac(algo, secret).update(rawBody).digest("hex");
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function websubConfig(): { callback: string; secret: string } | null {
  const base = process.env.PUBLIC_URL?.replace(/\/+$/, "");
  const secret = process.env.WEBSUB_SECRET;
  if (!base || !secret || !/^https:\/\//.test(base)) return null;
  return { callback: `${base}/api/websub`, secret };
}

export async function subscribe(ytId: string, cfg: { callback: string; secret: string }): Promise<boolean> {
  const body = new URLSearchParams({
    "hub.mode": "subscribe",
    "hub.topic": topicFor(ytId),
    "hub.callback": cfg.callback,
    "hub.verify": "async",
    "hub.secret": cfg.secret,
    "hub.lease_seconds": String(LEASE_SECONDS),
  });
  const res = await fetch(HUB, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } });
  return res.status === 202 || res.status === 204;
}

/** Subscribe channels that never subscribed or whose lease ends within `renewWithinMs`. */
export async function subscribeDue(renewWithinMs = 24 * 3_600_000) {
  const cfg = websubConfig();
  if (!cfg) return { skipped: "PUBLIC_URL (https) or WEBSUB_SECRET not set", requested: 0, failed: 0 };
  const subs = await subscriptionMap();
  let requested = 0;
  let failed = 0;
  for (const s of await resolvedSources()) {
    const cur = subs.get(s.externalId);
    if (cur?.expiresAt && cur.expiresAt.getTime() - Date.now() > renewWithinMs) continue;
    try {
      if (await subscribe(s.externalId, cfg)) {
        await markSubscriptionRequested(s.externalId);
        requested++;
      } else {
        await markSubscriptionRequested(s.externalId, "hub refused");
        failed++;
      }
    } catch (e) {
      await markSubscriptionRequested(s.externalId, (e as Error).message);
      failed++;
    }
  }
  return { requested, failed };
}
