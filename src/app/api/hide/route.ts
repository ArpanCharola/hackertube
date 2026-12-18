import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db/index.ts";
import { requireUser } from "@/lib/session.ts";
import { hideVideo, unhideVideo } from "@/lib/user-data.ts";

export const dynamic = "force-dynamic";

async function content(ytId: string) {
  const d = await db();
  return (await d.select({ id: schema.contentItem.id, creatorId: schema.contentItem.creatorId, laneId: schema.contentItem.laneId }).from(schema.contentItem).where(and(eq(schema.contentItem.platform, "youtube"), eq(schema.contentItem.externalId, ytId))).limit(1))[0];
}

/** POST hides a video (-0.3 on its lane, creator muted 7 days). DELETE undoes it. */
async function run(req: Request, undo: boolean) {
  const a = await requireUser(req);
  if ("res" in a) return a.res;
  const videoId = (await req.json().catch(() => ({}))).videoId;
  if (typeof videoId !== "string" || !/^[\w-]{11}$/.test(videoId)) return Response.json({ error: "bad video" }, { status: 400 });
  const c = await content(videoId);
  if (!c) return Response.json({ error: "unknown video" }, { status: 404 });
  if (undo) await unhideVideo(a.user.id, c);
  else await hideVideo(a.user.id, c);
  return new Response(null, { status: 204 });
}
export const POST = (req: Request) => run(req, false);
export const DELETE = (req: Request) => run(req, true);
