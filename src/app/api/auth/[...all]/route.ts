import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth.ts";
import { db } from "@/db/index.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const h = toNextJsHandler(auth);

export async function GET(req: Request) {
  await db();
  return h.GET(req);
}
export async function POST(req: Request) {
  await db();
  return h.POST(req);
}
