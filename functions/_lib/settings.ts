/**
 * Oddly backend — platform settings (key/value store in D1).
 */

import { now } from "./core.ts";

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM platform_settings WHERE key = ?").bind(key).first();
  return row ? (row as any).value : null;
}

export async function getSettingFlag(db: D1Database, key: string, fallback: boolean): Promise<boolean> {
  const v = await getSetting(db, key);
  if (v === null) return fallback;
  return v === "true" || v === "1";
}

export async function getSettingNumber(db: D1Database, key: string, fallback: number): Promise<number> {
  const v = await getSetting(db, key);
  if (v === null) return fallback;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

export async function setSetting(
  db: D1Database,
  key: string,
  value: string,
  updatedBy?: string | null
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO platform_settings (key, value, updated_at, updated_by)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    )
    .bind(key, value, now(), updatedBy ?? null)
    .run();
}
