import { counts, getMeta } from "@/lib/catalog.ts";
import { apiKey } from "@/lib/youtube.ts";
import { websubConfig } from "@/lib/websub.ts";
import type { SeedReport } from "@/lib/seed.ts";
import { db } from "@/db/index.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  await db();
  const seed = await getMeta<SeedReport>("seed-report");
  return Response.json({ ok: true, ...(await counts()), youtubeKey: !!apiKey(), websub: !!websubConfig(), skippedRows: seed?.skipped.length ?? null });
}
