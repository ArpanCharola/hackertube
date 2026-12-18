import { headers } from "next/headers";
import { db } from "../db/index.ts";
import { auth } from "./auth.ts";

export type AppUser = { id: string; email: string; name: string; onboardedAt: Date | null; onboardStep: number };

/** The signed-in user for this request, or null. Waits for migrations first. */
export async function currentUser(h?: Headers): Promise<AppUser | null> {
  await db();
  const s = await auth.api.getSession({ headers: h ?? (await headers()) });
  if (!s) return null;
  const u = s.user as typeof s.user & { onboardedAt?: Date | string | null; onboardStep?: number | null };
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    onboardedAt: u.onboardedAt ? new Date(u.onboardedAt) : null,
    onboardStep: u.onboardStep ?? 2,
  };
}

/** For route handlers: the user, or a 401 response to return. */
export async function requireUser(req: Request): Promise<{ user: AppUser } | { res: Response }> {
  const user = await currentUser(req.headers);
  if (!user) return { res: Response.json({ error: "sign in required" }, { status: 401 }) };
  return { user };
}
