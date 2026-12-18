import { authorized } from "@/lib/cron-auth.ts";
import { deleteOldContent } from "@/lib/catalog.ts";
import { subscribeDue } from "@/lib/websub.ts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Once a day: renew WebSub leases that end within 24h, then delete videos older than 30 days. Bearer CRON_SECRET. */
async function run(req: Request) {
  if (!authorized(req)) return new Response("unauthorized", { status: 401 });
  const renewed = await subscribeDue();
  const deleted = await deleteOldContent();
  return Response.json({ renewed, deleted });
}
export const GET = run;
export const POST = run;
