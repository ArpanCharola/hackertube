import { recordLease, sourceByChannelId, upsertVideo } from "@/lib/catalog.ts";
import { apiKey, parseAtom, videoDetails } from "@/lib/youtube.ts";
import { verifySignature, ytIdFromTopic } from "@/lib/websub.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Hub verification of intent: echo hub.challenge for topics we actually follow. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const mode = q.get("hub.mode");
  const topic = q.get("hub.topic") ?? "";
  const challenge = q.get("hub.challenge");
  const ytId = ytIdFromTopic(topic);
  if (!challenge || !ytId || !(await sourceByChannelId(ytId))) return new Response("unknown topic", { status: 404 });
  if (mode === "subscribe") await recordLease(ytId, Number(q.get("hub.lease_seconds")) || 0);
  else if (mode !== "unsubscribe") return new Response("bad mode", { status: 400 });
  return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
}

/** Content distribution: a signed Atom payload with the new or updated video(s). */
export async function POST(req: Request) {
  const secret = process.env.WEBSUB_SECRET;
  const raw = await req.text();
  if (!secret || !verifySignature(secret, raw, req.headers.get("x-hub-signature") ?? req.headers.get("x-hub-signature-256"))) {
    return new Response("bad signature", { status: 401 });
  }
  const entries = parseAtom(raw);
  const known: { e: (typeof entries)[number]; src: NonNullable<Awaited<ReturnType<typeof sourceByChannelId>>> }[] = [];
  for (const e of entries) {
    const src = await sourceByChannelId(e.channelYtId);
    if (src) known.push({ e, src });
  }
  // videos.list gives the duration (Shorts) and drops live streams; without a key the push's own fields are used
  const details = new Map<string, Awaited<ReturnType<typeof videoDetails>>[number]>();
  if (apiKey() && known.length) {
    try {
      for (const v of await videoDetails(known.map((k) => k.e.ytId))) details.set(v.ytId, v);
    } catch (err) {
      console.error("websub details:", (err as Error).message);
    }
  }
  for (const { e, src } of known) {
    const d = details.get(e.ytId);
    if (d) await upsertVideo(src, { ytId: d.ytId, title: d.title, thumb: d.thumb, publishedAt: d.publishedAt, durationS: d.durationS }, "websub", { live: d.live });
    else await upsertVideo(src, { ytId: e.ytId, title: e.title, thumb: null, publishedAt: e.publishedAt, durationS: null }, "websub");
  }
  return new Response(null, { status: 204 });
}
