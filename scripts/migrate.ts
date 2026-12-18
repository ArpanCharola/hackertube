// npm run db:migrate : apply drizzle/ migrations to TURSO_DATABASE_URL (default file:local.db).
import { readFileSync } from "node:fs";
for (const f of [".env.local", ".env"]) {
  try {
    for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
}
const { db, dbUrl } = await import("../src/db/index.ts");
await db();
console.log(`migrated ${dbUrl()}`);
process.exit(0);
