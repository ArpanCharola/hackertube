// npm run seed [-- --resolve] : load the CSVs; with --resolve also turn handles into channel ids and backfill uploads.
import { readFileSync } from "node:fs";

for (const f of [".env.local", ".env"]) {
  try {
    for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
}

const { seedFromCsv } = await import("../src/lib/seed.ts");
const { resolveSources, backfill } = await import("../src/lib/jobs.ts");
const { counts } = await import("../src/lib/catalog.ts");

const rep = await seedFromCsv();
console.log(`CSV dir: ${rep.dir}`);
if (rep.missingFiles.length) console.log(`Missing files (skipped): ${rep.missingFiles.join(", ")}`);
console.log(`youtube-channels: +${rep.youtube.added} new, ${rep.youtube.updated} refreshed`);
console.log(`personalities:    +${rep.people.added} new, ${rep.people.updated} refreshed (${rep.people.nameOnly} have no handle)`);
console.log(`instagram:        +${rep.instagram.added} new, ${rep.instagram.updated} refreshed`);
if (rep.skipped.length) {
  console.log(`\nSkipped ${rep.skipped.length} row(s):`);
  for (const s of rep.skipped) console.log(`  ${s.file}:${s.line}  ${s.name}  (${s.reason})`);
}

if (process.argv.includes("--resolve")) {
  const r = await resolveSources((d, t) => process.stdout.write(`\rresolving ${d}/${t}`));
  console.log(`\nresolved ${r.resolved}${r.skipped ? ` (${r.skipped})` : ""}`);
  if (r.guessed.length) {
    console.log(`\nMatched by name (title equals the name; please eyeball these):`);
    for (const g of r.guessed) console.log(`  ${g.name}  ->  ${g.handle}  "${g.title}"`);
  }
  if (r.unresolved.length) {
    console.log(`\nNo channel found for ${r.unresolved.length}:`);
    for (const u of r.unresolved) console.log(`  ${u.name}${u.handle ? "  " + u.handle : ""}`);
  }
  const b = await backfill({ onlyUnpolled: true, onProgress: (d, t) => process.stdout.write(`\rbackfilling ${d}/${t}`) });
  console.log(`\nbackfill (${b.mode}): ${b.polled} channels, +${b.added} videos, ${b.failed} failed`);
}
console.log("\n", await counts());
process.exit(0);
