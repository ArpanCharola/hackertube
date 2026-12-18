import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db/index.ts";
import { requireUser } from "@/lib/session.ts";
import { recordWatch } from "@/lib/user-data.ts";

export const dynamic = "force-dynamic";

const TYPES = new Set(["open", "watch_30s", "finish", "skip"]);

async function content(ytId: string) {
  const d = await db();
  return (await d.select({ id: schema.contentItem.id, creatorId: schema.contentItem.creatorId, laneId: schema.contentItem.laneId }).from(schema.contentItem).where(and(eq(schema.contentItem.platform, "youtube"), eq(schema.contentItem.externalId, ytId))).limit(1))[0];
}

export async function POST(req: Request) {
  const a = await requireUser(req);
  if ("res" in a) return a.res;
  let b: { videoId?: unknown; type?: unknown; seconds?: unknown };
  try {
    // sendBeacon posts text/plain, so parse the body ourselves.
    b = JSON.parse(await req.text());
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  const videoId = typeof b.videoId === "string" ? b.videoId : "";
  const type = typeof b.type === "string" ? b.type : "";
  if (!/^[\w-]{11}$/.test(videoId) || !TYPES.has(type)) return Response.json({ error: "bad event" }, { status: 400 });
  const c = await content(videoId);
  if (!c) return Response.json({ error: "unknown video" }, { status: 404 });
  await recordWatch(a.user.id, c, type as "open" | "watch_30s" | "finish" | "skip", Math.max(0, Number(b.seconds) || 0));
  return new Response(null, { status: 204 });
}
