import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Applies every migrations/*.sql file in order to a local SQLite handle (node:sqlite DatabaseSync).
 * Tracks applied files in d1_migrations, the same table name Wrangler uses for D1.
 * Databases created before tracking existed (users table present, empty tracking table) are adopted:
 * every file up to TRACKING_BASELINE is recorded as applied, and later files are run.
 */
/** Last migration that existed before tracking was introduced. Databases created earlier already contain it. */
export const TRACKING_BASELINE = "0002_seed_defaults.sql";

export function applyMigrations(raw: { exec(sql: string): void; prepare(sql: string): { all(): any[]; get(...a: any[]): any; run(...a: any[]): any } }, dir: string): string[] {
  raw.exec("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, applied_at INTEGER NOT NULL)");
  const files = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  const applied = new Set((raw.prepare("SELECT name FROM d1_migrations").all() as { name: string }[]).map((r) => r.name));
  const hasUsers = raw.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  const adoptExisting = !!hasUsers && applied.size === 0;
  const ran: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    if (adoptExisting && f <= TRACKING_BASELINE) {
      raw.prepare("INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)").run(f, Date.now());
      applied.add(f);
      continue;
    }
    raw.exec("BEGIN");
    try {
      raw.exec(readFileSync(path.join(dir, f), "utf8"));
      raw.prepare("INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)").run(f, Date.now());
      raw.exec("COMMIT");
      ran.push(f);
    } catch (e) {
      raw.exec("ROLLBACK");
      throw new Error(`Migration ${f} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return ran;
}
