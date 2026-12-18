import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { resolve } from "node:path";
import * as schema from "./schema.ts";

export type DB = LibSQLDatabase<typeof schema>;

type Cache = { client?: Client; db?: DB; ready?: Promise<DB>; url?: string };
const g = globalThis as unknown as { __htDb?: Cache };

/** file:local.db until Turso keys are set (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN). */
export function dbUrl(): string {
  return process.env.TURSO_DATABASE_URL?.trim() || "file:local.db";
}

/** The Drizzle handle without waiting for migrations. Better Auth needs it synchronously; everything else uses db(). */
export function rawDb(): DB {
  const c = (g.__htDb ??= {});
  const url = dbUrl();
  if (c.db && c.url === url) return c.db;
  c.client?.close();
  c.url = url;
  c.ready = undefined;
  c.client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
  c.db = drizzle(c.client, { schema });
  return c.db;
}

/** The shared Drizzle handle, migrated on first use. Every query in the app goes through here. */
export function db(): Promise<DB> {
  const d = rawDb();
  const c = g.__htDb!;
  c.ready ??= (async () => {
    await c.client!.execute("PRAGMA foreign_keys = ON");
    await migrate(d, { migrationsFolder: resolve(/*turbopackIgnore: true*/ process.cwd(), "drizzle") });
    return d;
  })();
  c.ready.catch(() => (c.ready = undefined));
  return c.ready;
}

/** Test helper: drop the cached connection so the next call opens whatever TURSO_DATABASE_URL points at now. */
export function resetDb() {
  g.__htDb?.client?.close();
  g.__htDb = undefined;
}

export { schema };
