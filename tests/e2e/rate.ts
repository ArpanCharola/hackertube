// node tests/e2e/rate.ts <label> ...   Scores each persona out of 10 from the numbers in docs/e2e-<label>.json.
// A crude, repeatable rubric (variety 3, relevance 2.5, depth 1.5, freshness 1.5, behaviour 1.5). It checks the feed's shape,
// not whether a person would enjoy it: read it next to the screenshots.
import { readFileSync } from "node:fs";

type R = { email: string; failed?: string; total?: number; first24?: { creators: number; maxFromOne: number; explore: number; under48h: number }; stillThereAfterHide?: boolean; errors?: string[]; signInToFeedMs?: number; lastTab?: { empty: boolean } };

export function rate(r: R): { score: number; parts: Record<string, number> } {
  if (r.failed || !r.first24) return { score: 0, parts: {} };
  const f = r.first24;
  const variety = Math.max(0, (f.creators >= 14 ? 3 : f.creators >= 10 ? 2.5 : f.creators >= 7 ? 1.5 : 0.5) - (f.maxFromOne > 6 ? 0.5 : 0));
  const rel = 1 - f.explore / 24;
  const relevance = rel >= 0.85 ? 2.5 : rel >= 0.6 ? 1.8 : 1;
  const t = r.total ?? 0;
  const depth = t >= 150 ? 1.5 : t >= 80 ? 1 : t >= 30 ? 0.5 : 0;
  const fresh = f.under48h / 24;
  const freshness = fresh >= 0.6 ? 1.5 : fresh >= 0.3 ? 1 : 0.5;
  const ok = r.stillThereAfterHide === false && !(r.errors?.length) && (r.signInToFeedMs ?? 0) < 3500 && !r.lastTab?.empty;
  const behaviour = ok ? 1.5 : 0.75;
  const parts = { variety, relevance, depth, freshness, behaviour };
  return { score: Math.round((variety + relevance + depth + freshness + behaviour) * 10) / 10, parts };
}

if (process.argv[1]?.endsWith("rate.ts")) {
  for (const label of process.argv.slice(2)) {
    const j = JSON.parse(readFileSync(`docs/e2e-${label}.json`, "utf8")) as { out: R[] };
    const rows = j.out.map((r) => ({ email: r.email.split("@")[0], ...rate(r) }));
    for (const r of rows) console.log(label, r.email, r.score, JSON.stringify(r.parts));
    console.log(label, "average", (rows.reduce((a, r) => a + r.score, 0) / rows.length).toFixed(2));
  }
}
