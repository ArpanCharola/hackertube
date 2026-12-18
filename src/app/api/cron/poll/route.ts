import { authorized } from "@/lib/cron-auth.ts";
import { pollNew } from "@/lib/jobs.ts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** The safety-net poll behind WebSub: public RSS per channel, videos.list for anything new. Bearer CRON_SECRET. */
async function run(req: Request) {
  if (!authorized(req)) return new Response("unauthorized", { status: 401 });
  return Response.json(await pollNew());
}
export const GET = run;
export const POST = run;
