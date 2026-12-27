import type { Env } from "./env";
import { DEFAULTS } from "./constants";
import { HttpError, now, uid, sha256Hex, hmacHex } from "./lib";

export type Settings = Record<string, string | number | boolean>;

export async function getSettings(db: D1Database): Promise<Settings> {
  const rows = await db.prepare("SELECT key, value, value_type FROM platform_settings").all<{
    key: string;
    value: string;
    value_type: string;
  }>();
  const out: Settings = {};
  for (const r of rows.results ?? []) {
    if (r.value_type === "bool") out[r.key] = r.value === "true";
    else if (r.value_type === "int") out[r.key] = Number(r.value);
    else out[r.key] = r.value;
  }
  return { ...defaultsAsSettings(), ...out };
}

function defaultsAsSettings(): Settings {
  return {
    signup_reward_enabled: DEFAULTS.signupRewardEnabled,
    signup_reward_credits: DEFAULTS.signupRewardAmount,
    fee_bps: DEFAULTS.feeBps,
    transfers_enabled: DEFAULTS.transferEnabled,
    transfer_min_credits: DEFAULTS.transferMin,
    transfer_max_credits: DEFAULTS.transferMax,
    min_order_shares: DEFAULTS.minOrderShares,
    max_order_shares: DEFAULTS.maxOrderShares,
    max_order_credits: DEFAULTS.maxOrderCredits,
    registration_enabled: DEFAULTS.registrationEnabled,
    email_verification_required: DEFAULTS.emailVerificationRequired,
    maintenance_mode: DEFAULTS.maintenanceMode,
    promo_max_credits: DEFAULTS.maxPromoCredits,
    site_name: "Oddly",
    default_theme: "system",
    brand_accent_color: "#3D7BF6",
    site_logo_url: "",
    site_announcement: "",
  };
}

export function s(settings: Settings, key: string): string {
  return String(settings[key] ?? "");
}
export function n(settings: Settings, key: string): number {
  return Number(settings[key] ?? 0);
}
export function b(settings: Settings, key: string): boolean {
  return settings[key] === true || settings[key] === "true";
}

export interface LedgerMove {
  userId: string;
  dAvail: number;
  dRes: number;
  type: string;
  idem: string;
  marketId?: string | null;
  orderId?: string | null;
  transferId?: string | null;
  memo?: string | null;
  actor?: string | null;
  creditClass?: "PROMO" | "CASH";
}

/**
 * Append-only ledger movement. Produces two statements that must run in order:
 * 1) insert ledger row, capturing previous balances via subqueries,
 * 2) apply the delta to the balance row.
 * CHECK constraints on balances/ledger abort the entire batch on negative results.
 */
export function ledgerMove(db: D1Database, m: LedgerMove, at = now()): D1PreparedStatement[] {
  const amount = m.dAvail + m.dRes;
  return [
    db
      .prepare(
        `INSERT INTO ledger (id, user_id, type, credit_class, amount_units, delta_available, delta_reserved,
          prev_available, new_available, prev_reserved, new_reserved, market_id, order_id, transfer_id,
          status, idempotency_key, memo, actor_user_id, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, available_units, available_units + ?, reserved_units, reserved_units + ?,
          ?, ?, ?, 'POSTED', ?, ?, ?, ?
         FROM balances WHERE user_id = ?`
      )
      .bind(
        uid(),
        m.userId,
        m.type,
        m.creditClass ?? "PROMO",
        amount,
        m.dAvail,
        m.dRes,
        m.dAvail,
        m.dRes,
        m.marketId ?? null,
        m.orderId ?? null,
        m.transferId ?? null,
        m.idem,
        m.memo ?? null,
        m.actor ?? null,
        at,
        m.userId
      ),
    db
      .prepare(
        "UPDATE balances SET available_units = available_units + ?, reserved_units = reserved_units + ?, updated_at = ? WHERE user_id = ?"
      )
      .bind(m.dAvail, m.dRes, at, m.userId),
  ];
}

export function auditStmt(
  db: D1Database,
  p: {
    actor: string | null;
    action: string;
    entityType: string;
    entityId: string | null;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
    ip?: string | null;
  },
  at = now()
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json, reason, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      uid(),
      p.actor,
      p.action,
      p.entityType,
      p.entityId,
      p.before === undefined ? null : JSON.stringify(p.before),
      p.after === undefined ? null : JSON.stringify(p.after),
      p.reason ?? null,
      p.ip ?? null,
      at
    );
}

export function notifyStmt(
  db: D1Database,
  userId: string,
  kind: string,
  title: string,
  body: string,
  link: string | null = null,
  at = now()
): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO notifications (id, user_id, kind, title, body, link, read_at, email_status, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)"
    )
    .bind(uid(), userId, kind, title.slice(0, 140), body.slice(0, 1000), link, at);
}

/**
 * Market version guard. Every book mutation inserts (market_id, next_version).
 * The primary key makes concurrent mutations on the same market conflict,
 * which aborts the whole batch atomically.
 */
export function versionGuard(db: D1Database, marketId: string, expectedVersion: number, at = now()): D1PreparedStatement[] {
  return [
    db
      .prepare("INSERT INTO market_versions (market_id, version, created_at) VALUES (?, ?, ?)")
      .bind(marketId, expectedVersion + 1, at),
    db
      .prepare("UPDATE markets SET book_version = ? WHERE id = ? AND book_version = ?")
      .bind(expectedVersion + 1, marketId, expectedVersion),
  ];
}

export async function rateLimit(db: D1Database, bucket: string, limit: number, windowSec: number): Promise<void> {
  const at = now();
  const windowStart = at - windowSec * 1000;
  await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, window_start) VALUES (?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END,
         window_start = CASE WHEN rate_limits.window_start < ? THEN ? ELSE rate_limits.window_start END`
    )
    .bind(bucket, at, windowStart, windowStart, at)
    .run();
  const row = await db.prepare("SELECT count FROM rate_limits WHERE bucket = ?").bind(bucket).first<{ count: number }>();
  if (row && row.count > limit) {
    throw new HttpError(429, "Too many requests. Please wait and try again.", "RATE_LIMITED");
  }
}

export interface SessionUser {
  id: string;
  public_id: string;
  email: string;
  username: string | null;
  display_name: string | null;
  bio: string | null;
  avatar_media_id: string | null;
  is_public_profile: number;
  show_positions: number;
  notify_email: number;
  status: string;
  trading_restricted: number;
  transfers_restricted: number;
  promo_eligible: number;
  transfer_limit_units: number | null;
  email_verified_at: number | null;
  created_at: number;
}

export const SESSION_COLUMNS = `u.id, u.public_id, u.email, u.username, u.display_name, u.bio, u.avatar_media_id,
  u.is_public_profile, u.show_positions, u.notify_email, u.status, u.trading_restricted, u.transfers_restricted,
  u.promo_eligible, u.transfer_limit_units, u.email_verified_at, u.created_at`;

export async function createSession(
  db: D1Database,
  env: Env,
  userId: string,
  ip: string,
  userAgent: string
): Promise<{ token: string; expiresAt: number }> {
  const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
  const id = await hmacHex(env.SESSION_SECRET, token);
  const at = now();
  const expiresAt = at + 30 * 24 * 3600 * 1000;
  await db
    .prepare(
      "INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(id, userId, at, expiresAt, at, ip, userAgent.slice(0, 300))
    .run();
  return { token, expiresAt };
}

export async function sessionIdFor(env: Env, token: string): Promise<string> {
  return hmacHex(env.SESSION_SECRET, token);
}

export async function currentUser(db: D1Database, env: Env, req: Request): Promise<SessionUser | null> {
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(/(?:^|;\s*)oddly_session=([^;]+)/);
  if (!m) return null;
  const sid = await sessionIdFor(env, decodeURIComponent(m[1]));
  const row = await db
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM sessions se JOIN users u ON u.id = se.user_id
       WHERE se.id = ? AND se.revoked_at IS NULL AND se.expires_at > ?`
    )
    .bind(sid, now())
    .first<SessionUser>();
  if (!row) return null;
  if (row.status === "deleted") return null;
  await db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ? AND last_seen_at < ?").bind(now(), sid, now() - 300000).run();
  return row;
}

export interface AdminContext {
  role: "superadmin" | "admin" | "moderator";
  permissions: Set<string>;
}

const ROLE_PERMISSIONS: Record<string, string[]> = {
  superadmin: ["*"],
  admin: [
    "dashboard.view",
    "users.view",
    "users.moderate",
    "users.restrict",
    "markets.manage",
    "markets.approve",
    "markets.resolve",
    "wallet.view",
    "wallet.adjust",
    "wallet.promos",
    "comments.moderate",
    "announcements.publish",
    "audit.view",
    "settings.view",
    "settings.edit",
    "categories.manage",
    "disputes.handle",
  ],
  moderator: ["dashboard.view", "users.view", "comments.moderate", "disputes.handle", "audit.view"],
};

export async function adminContext(db: D1Database, userId: string): Promise<AdminContext | null> {
  const row = await db
    .prepare("SELECT role FROM admin_users WHERE user_id = ? AND disabled_at IS NULL")
    .bind(userId)
    .first<{ role: AdminContext["role"] }>();
  if (!row) return null;
  const extra = await db.prepare("SELECT permission FROM admin_permissions WHERE user_id = ?").bind(userId).all<{ permission: string }>();
  const perms = new Set<string>(ROLE_PERMISSIONS[row.role] ?? []);
  for (const p of extra.results ?? []) perms.add(p.permission);
  return { role: row.role, permissions: perms };
}

export function can(ctx: AdminContext | null, permission: string): boolean {
  if (!ctx) return false;
  return ctx.permissions.has("*") || ctx.permissions.has(permission);
}

export function requirePermission(ctx: AdminContext | null, permission: string): AdminContext {
  if (!ctx) throw new HttpError(403, "Administrator access required.", "FORBIDDEN");
  if (!can(ctx, permission)) throw new HttpError(403, `Missing permission: ${permission}.`, "FORBIDDEN");
  return ctx;
}

export async function sha256(s: string): Promise<string> {
  return sha256Hex(s);
}
