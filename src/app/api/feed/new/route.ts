import { countNew } from "@/lib/feed.ts";
import { requireUser } from "@/lib/session.ts";

export const dynamic = "force-dynamic";

/** The 30-60s refresh: how many videos arrived since the feed on screen was made. */
export async function GET(req: Request) {
  const a = await requireUser(req);
  if ("res" in a) return a.res;
  const q = new URL(req.url).searchParams;
  const since = Number(q.get("since") ?? 0) || Date.now();
  return Response.json({ count: await countNew(a.user.id, since, q.get("lane")), at: Date.now() }, { headers: { "cache-control": "no-store" } });
}
