import { authorized } from "@/lib/cron-auth.ts";
import { subscribeDue } from "@/lib/websub.ts";

export const dynamic = "force-dynamic";

/** Ask the hub to push every followed channel here (Bearer CRON_SECRET). Safe to call repeatedly. */
export async function POST(req: Request) {
  if (!authorized(req)) return new Response("unauthorized", { status: 401 });
  return Response.json(await subscribeDue(Infinity));
}
