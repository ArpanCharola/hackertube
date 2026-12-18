/** Guards operational endpoints: Bearer CRON_SECRET (Vercel Cron sends it too). With no secret set, open only in development. */
export function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const h = req.headers.get("authorization") ?? "";
  return h === `Bearer ${secret}`;
}
