/**
 * Oddly backend — admin audit log helper (immutable, append-only).
 */

import { now, uuid } from "./core.ts";

export async function audit(
  db: D1Database,
  adminUserId: string | null,
  action: string,
  opts: {
    targetType?: string;
    targetId?: string;
    prevValue?: unknown;
    newValue?: unknown;
    reason?: string;
    ip?: string;
  } = {}
): Promise<void> {
  if (!adminUserId) return;
  await db
    .prepare(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, prev_value, new_value, reason, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      uuid(),
      adminUserId,
      action,
      opts.targetType ?? null,
      opts.targetId ?? null,
      opts.prevValue !== undefined ? (typeof opts.prevValue === "string" ? opts.prevValue : JSON.stringify(opts.prevValue)) : null,
      opts.newValue !== undefined ? (typeof opts.newValue === "string" ? opts.newValue : JSON.stringify(opts.newValue)) : null,
      opts.reason ?? null,
      opts.ip ?? null,
      now()
    )
    .run();
}
