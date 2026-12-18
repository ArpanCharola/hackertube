import { getFeed } from "@/lib/feed.ts";
import { requireUser } from "@/lib/session.ts";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const a = await requireUser(req);
  if ("res" in a) return a.res;
  const q = new URL(req.url).searchParams;
  const page = await getFeed(a.user.id, {
    lane: q.get("lane"),
    offset: Number(q.get("offset") ?? 0) || 0,
    limit: Number(q.get("limit") ?? 24) || 24,
    asof: Number(q.get("asof") ?? 0) || undefined,
  });
  return Response.json(page, { headers: { "cache-control": "no-store" } });
}
