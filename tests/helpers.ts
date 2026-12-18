import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetDb } from "../src/db/index.ts";

/** A fresh migrated database per test file. */
export function useTempDb() {
  const dir = mkdtempSync(join(tmpdir(), "ht-"));
  process.env.TURSO_DATABASE_URL = "file:" + join(dir, "t.db").replace(/\\/g, "/");
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-1234";
  resetDb();
  return () => {
    resetDb();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  };
}
