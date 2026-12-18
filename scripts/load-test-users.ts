// npm run load-users [-- --resolve] : create the personas in data/test-users/*.csv (account, lanes, topics, follows).
// With --resolve also turn their handles into channel ids and pull recent uploads (YouTube quota: about 3 units a channel).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

for (const f of [".env.local", ".env"]) {
  try {
    for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
}

const { loadPersonas, parsePersonaCsv, createUserViaAuth } = await import("../src/lib/testusers.ts");
const { resolveSources, backfill } = await import("../src/lib/jobs.ts");
const { backfillTopicsFromSources } = await import("../src/lib/topics.ts");

const di = process.argv.indexOf("--dir");
const dir = di > 0 ? process.argv[di + 1] : "data/test-users";
const password = process.env.TEST_USER_PASSWORD || "claude-test-pass-1";
const files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".csv"));
if (!files.length) throw new Error(`no CSV files in ${dir}`);
for (const f of files) {
  const rows = parsePersonaCsv(readFileSync(join(dir, f), "utf8"));
  const rep = await loadPersonas(rows, { file: `${dir}/${f}`, createUser: (email, name) => createUserViaAuth(email, name, password) });
  console.log(`${f}: ${rows.length} rows, ${rep.users.length} users, ${rep.creators} follows`);
  for (const u of rep.users) {
    console.log(`  ${u.email}: ${u.follows} follows, lanes [${u.lanes.join(", ")}], topics [${u.topics.join(", ")}]${u.skipped.length ? `, skipped ${u.skipped.length}` : ""}`);
    for (const s of u.skipped.slice(0, 5)) console.log(`      - ${s}`);
  }
}
console.log(`topics tagged from categories on ${await backfillTopicsFromSources()} sources`);
if (process.argv.includes("--resolve")) {
  const r = await resolveSources((d, t) => process.stdout.write(`\rresolving ${d}/${t}`));
  console.log(`\nresolved ${r.resolved}${r.skipped ? ` (${r.skipped})` : ""}, ${r.unresolved.length} not found`);
  const b = await backfill({ onlyUnpolled: true, onProgress: (d, t) => process.stdout.write(`\rbackfilling ${d}/${t}`) });
  console.log(`\nbackfill (${b.mode}): ${b.polled} channels, +${b.added} videos, ${b.failed} failed`);
}
process.exit(0);
