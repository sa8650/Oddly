import type { Env } from "./env";
import type { SessionUser, AdminContext } from "./db";
import { getSettings, auditStmt, requirePermission, notifyStmt, n, rateLimit } from "./db";
import { HttpError, now, uid, asInt, asString, asEnum, readJson, json, toUnits } from "./lib";
import { ADMIN_ROLES } from "./constants";
import { listAdminMarkets } from "./markets";
import { paymentsEnabled } from "./payments";
import { sendEmail } from "./email";
import { credentialRow, deleteCredentialStmt, saveCredentialStmt, setPlatformValueStmt, secretsMatch } from "./secrets";

export async function dashboard(env: Env, admin: AdminContext): Promise<Response> {
  requirePermission(admin, "dashboard.view");
  const db = env.DB;
  const counts = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM users WHERE status <> 'system') AS accounts,
        (SELECT COUNT(*) FROM users WHERE email_verified_at IS NOT NULL AND status <> 'system') AS verified,
        (SELECT COUNT(*) FROM users WHERE status = 'suspended') AS suspended,
        (SELECT COUNT(*) FROM markets WHERE status = 'OPEN') AS active_markets,
        (SELECT COUNT(*) FROM markets WHERE status = 'PENDING_APPROVAL') AS pending_markets,
        (SELECT COUNT(*) FROM markets WHERE status = 'CLOSED' OR status = 'PAUSED' OR status = 'PENDING_RESOLUTION') AS closed_markets,
        (SELECT COUNT(*) FROM markets WHERE status = 'RESOLVED') AS resolved_markets,
        (SELECT COALESCE(SUM(volume_units), 0) FROM markets) AS volume_units,
        (SELECT COUNT(*) FROM trades) AS trades,
        (SELECT COUNT(*) FROM comment_reports WHERE status = 'OPEN') AS open_reports,
        (SELECT COUNT(*) FROM disputes WHERE status = 'OPEN') AS open_disputes,
        (SELECT COUNT(*) FROM orders WHERE status IN ('OPEN','PARTIAL')) AS open_orders,
        (SELECT COALESCE(SUM(available_units), 0) FROM balances WHERE user_id <> 'escrow' AND user_id <> 'system') AS available_units,
        (SELECT COALESCE(SUM(reserved_units), 0) FROM balances) AS reserved_units,
        (SELECT available_units FROM balances WHERE user_id = 'escrow') AS escrow_units,
        (SELECT COUNT(*) FROM funding_requests WHERE status = 'PENDING') AS pending_funding,
        (SELECT COUNT(*) FROM withdrawal_requests WHERE status IN ('PENDING','APPROVED','PROCESSING')) AS pending_withdrawals`
    )
    .first<any>();
  return json({
    dashboard: {
      accounts: counts.accounts,
      verifiedUsers: counts.verified,
      suspendedUsers: counts.suspended,
      activeMarkets: counts.active_markets,
      pendingMarkets: counts.pending_markets,
      closedMarkets: counts.closed_markets,
      resolvedMarkets: counts.resolved_markets,
      tradedVolumeUnits: counts.volume_units,
      trades: counts.trades,
      openOrders: counts.open_orders,
      pendingReports: counts.open_reports,
      openDisputes: counts.open_disputes,
      availableUnits: counts.available_units,
      reservedUnits: counts.reserved_units,
      escrowUnits: counts.escrow_units ?? 0,
      pendingAdminActions: counts.pending_markets + counts.open_reports + counts.open_disputes + (paymentsEnabled(env) ? counts.pending_funding + counts.pending_withdrawals : 0),
      payments: { enabled: paymentsEnabled(env), pendingFunding: paymentsEnabled(env) ? counts.pending_funding : null, pendingWithdrawals: paymentsEnabled(env) ? counts.pending_withdrawals : null },
    },
  });
}

export async function searchUsers(env: Env, admin: AdminContext, url: URL): Promise<Response> {
  requirePermission(admin, "users.view");
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  if (!q) {
    const rows = await env.DB.prepare("SELECT id, public_id, email, username, status, created_at, email_verified_at FROM users WHERE status <> 'system' ORDER BY created_at DESC LIMIT 50").all();
    return json({ users: rows.results ?? [] });
  }
  const rows = await env.DB.prepare(
    "SELECT id, public_id, email, username, status, created_at, email_verified_at FROM users WHERE status <> 'system' AND (public_id = ? OR email LIKE ? OR username LIKE ?) LIMIT 50"
  ).bind(q, `%${q}%`, `%${q}%`).all();
  return json({ users: rows.results ?? [] });
}

export async function userDetail(env: Env, admin: AdminContext, userId: string): Promise<Response> {
  requirePermission(admin, "users.view");
  const db = env.DB;
  const u = await db.prepare(
    `SELECT id, public_id, email, username, display_name, status, trading_restricted, transfers_restricted, promo_eligible,
            transfer_limit_units, email_verified_at, created_at, last_login_at, failed_logins, locked_until
     FROM users WHERE id = ?`
  ).bind(userId).first<any>();
  if (!u) throw new HttpError(404, "User not found.", "NOT_FOUND");
  const bal = await db.prepare("SELECT available_units, reserved_units FROM balances WHERE user_id = ?").bind(userId).first<any>();
  const positions = await db.prepare("SELECT p.outcome, p.shares, p.cost_units, p.realized_units, m.slug, m.question, m.status FROM positions p JOIN markets m ON m.id = p.market_id WHERE p.user_id = ? AND (p.shares > 0 OR p.realized_units <> 0) ORDER BY p.updated_at DESC LIMIT 100").bind(userId).all();
  const ledger = await db.prepare("SELECT id, type, amount_units, prev_available, new_available, prev_reserved, new_reserved, market_id, order_id, transfer_id, memo, created_at FROM ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").bind(userId).all();
  const logins = await db.prepare("SELECT success, ip, user_agent, created_at FROM login_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 30").bind(userId).all();
  const actions = await db.prepare("SELECT action, reason, created_at, actor_user_id FROM audit_logs WHERE entity_id = ? ORDER BY created_at DESC LIMIT 50").bind(userId).all();
  const admin_ = await db.prepare("SELECT role FROM admin_users WHERE user_id = ? AND disabled_at IS NULL").bind(userId).first<any>();
  return json({
    user: { ...u, transferLimitUnits: u.transfer_limit_units, adminRole: admin_?.role ?? null },
    balance: { availableUnits: bal?.available_units ?? 0, reservedUnits: bal?.reserved_units ?? 0 },
    positions: positions.results ?? [],
    ledger: ledger.results ?? [],
    logins: logins.results ?? [],
    audit: actions.results ?? [],
  });
}

export async function userAction(env: Env, admin: AdminContext, actor: SessionUser, userId: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "users.restrict");
  const db = env.DB;
  const action = asEnum(body.action, "Action", [
    "SUSPEND", "RESTORE", "RESTRICT_TRADING", "UNRESTRICT_TRADING", "RESTRICT_TRANSFERS", "UNRESTRICT_TRANSFERS",
    "PROMO_ELIGIBLE", "PROMO_INELIGIBLE", "SET_TRANSFER_LIMIT",
  ] as const);
  const reason = asString(body.reason, "Reason", 5, 500)!;
  const target = await db.prepare("SELECT id, status, public_id FROM users WHERE id = ?").bind(userId).first<any>();
  if (!target || target.status === "system") throw new HttpError(404, "User not found.", "NOT_FOUND");
  if (target.id === actor.id) throw new HttpError(400, "You cannot change your own restrictions.", "VALIDATION");
  const at = now();
  const stmts: D1PreparedStatement[] = [];
  const sets: Record<string, string> = {
    SUSPEND: "status = 'suspended'",
    RESTORE: "status = 'active'",
    RESTRICT_TRADING: "trading_restricted = 1",
    UNRESTRICT_TRADING: "trading_restricted = 0",
    RESTRICT_TRANSFERS: "transfers_restricted = 1",
    UNRESTRICT_TRANSFERS: "transfers_restricted = 0",
    PROMO_ELIGIBLE: "promo_eligible = 1",
    PROMO_INELIGIBLE: "promo_eligible = 0",
  };
  if (action === "SET_TRANSFER_LIMIT") {
    const limit = body.limitCredits === null ? null : asInt(body.limitCredits, "Limit", 0, 10000000);
    stmts.push(db.prepare("UPDATE users SET transfer_limit_units = ?, updated_at = ? WHERE id = ?").bind(limit === null ? null : toUnits(limit), at, userId));
  } else {
    stmts.push(db.prepare(`UPDATE users SET ${sets[action]}, updated_at = ? WHERE id = ?`).bind(at, userId));
  }
  if (action === "SUSPEND") {
    stmts.push(db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(at, userId));
  }
  stmts.push(auditStmt(db, { actor: actor.id, action: `user.${action.toLowerCase()}`, entityType: "user", entityId: userId, before: { status: target.status }, after: { action, limit: body.limitCredits ?? null }, reason, ip }, at));
  stmts.push(notifyStmt(db, userId, "ACCOUNT_STATUS", "Account update", `An administrator updated your account (${action.toLowerCase().replace(/_/g, " ")}). Reason: ${reason}`, "/account", at));
  await db.batch(stmts);
  return json({ ok: true });
}

export async function markets(env: Env, admin: AdminContext, url: URL): Promise<Response> {
  return listAdminMarkets(env, admin, url);
}

export async function auditLog(env: Env, admin: AdminContext, url: URL): Promise<Response> {
  requirePermission(admin, "audit.view");
  const entity = url.searchParams.get("entityType");
  const limit = Math.min(200, Number(url.searchParams.get("limit") ?? 100) || 100);
  const rows = entity
    ? await env.DB.prepare("SELECT a.*, u.public_id AS actor_public_id FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id WHERE a.entity_type = ? ORDER BY a.created_at DESC LIMIT ?").bind(entity, limit).all()
    : await env.DB.prepare("SELECT a.*, u.public_id AS actor_public_id FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.created_at DESC LIMIT ?").bind(limit).all();
  return json({ entries: rows.results ?? [] });
}

const SETTING_RULES: Record<string, { type: "bool" | "int" | "string"; min?: number; max?: number; maxLen?: number; values?: string[]; allowEmpty?: boolean }> = {
  site_name: { type: "string", maxLen: 60 },
  default_theme: { type: "string", values: ["light", "dark", "system"] },
  brand_accent_color: { type: "string", maxLen: 7 },
  site_logo_url: { type: "string", maxLen: 500, allowEmpty: true },
  site_announcement: { type: "string", maxLen: 300, allowEmpty: true },
  default_language: { type: "string", values: ["en"] },
  maintenance_mode: { type: "bool" },
  registration_enabled: { type: "bool" },
  email_verification_required: { type: "bool" },
  signup_reward_enabled: { type: "bool" },
  signup_reward_credits: { type: "int", min: 0, max: 1000000 },
  promo_max_credits: { type: "int", min: 0, max: 100000000 },
  promo_expiry_days: { type: "int", min: 0, max: 3650 },
  min_account_age_hours: { type: "int", min: 0, max: 8760 },
  transfers_enabled: { type: "bool" },
  transfer_min_credits: { type: "int", min: 1, max: 10000000 },
  transfer_max_credits: { type: "int", min: 1, max: 10000000 },
  min_order_shares: { type: "int", min: 1, max: 1000000 },
  max_order_shares: { type: "int", min: 1, max: 10000000 },
  max_order_credits: { type: "int", min: 1, max: 100000000 },
  fee_bps: { type: "int", min: 0, max: 500 },
  market_approval_required: { type: "bool" },
  comments_enabled: { type: "bool" },
  comment_rate_limit_per_hour: { type: "int", min: 1, max: 1000 },
  email_provider: { type: "string", values: ["resend", "none"] },
  email_notifications_enabled: { type: "bool" },
};

export async function getAdminSettings(env: Env, admin: AdminContext): Promise<Response> {
  requirePermission(admin, "settings.view");
  const settings = await getSettings(env.DB);
  return json({ settings, rules: SETTING_RULES });
}

export async function updateAdminSettings(env: Env, admin: AdminContext, actor: SessionUser, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "settings.edit");
  const entries = Object.entries(body);
  if (entries.length === 0 || entries.length > 30) throw new HttpError(400, "Provide between 1 and 30 settings.", "VALIDATION");
  const current = await getSettings(env.DB);
  const stmts: D1PreparedStatement[] = [];
  const at = now();
  for (const [key, value] of entries) {
    const rule = SETTING_RULES[key];
    if (!rule) throw new HttpError(400, `Unknown or non-editable setting: ${key}.`, "VALIDATION");
    let stored: string;
    if (rule.type === "bool") {
      if (typeof value !== "boolean") throw new HttpError(400, `${key} must be true or false.`, "VALIDATION");
      stored = value ? "true" : "false";
    } else if (rule.type === "int") {
      stored = String(asInt(value, key, rule.min ?? 0, rule.max ?? Number.MAX_SAFE_INTEGER));
    } else {
      const s = rule.allowEmpty && value === "" ? "" : asString(value, key, 1, rule.maxLen ?? 200)!;
      if (rule.values && !rule.values.includes(s)) throw new HttpError(400, `${key} has an invalid value.`, "VALIDATION");
      if (key === "brand_accent_color" && !/^#[0-9a-fA-F]{6}$/.test(s)) {
        throw new HttpError(400, "Brand accent color must be a hex color like #3D7BF6.", "VALIDATION");
      }
      if (key === "site_logo_url" && s !== "" && !/^(https:\/\/|\/api\/media\/|\/)/.test(s)) {
        throw new HttpError(400, "Logo URL must start with https:// or / (for example an uploaded media URL).", "VALIDATION");
      }
      stored = s;
    }
    if (key === "transfer_max_credits" && Number(stored) < n(current, "transfer_min_credits")) {
      throw new HttpError(400, "Maximum transfer must be at least the minimum.", "VALIDATION");
    }
    if (key === "transfer_min_credits" && Number(stored) > n(current, "transfer_max_credits")) {
      throw new HttpError(400, "Minimum transfer cannot exceed the maximum.", "VALIDATION");
    }
    stmts.push(
      env.DB.prepare("UPDATE platform_settings SET value = ?, updated_by = ?, updated_at = ? WHERE key = ?").bind(stored, actor.id, at, key)
    );
    stmts.push(auditStmt(env.DB, { actor: actor.id, action: "settings.update", entityType: "setting", entityId: key, before: { value: current[key] ?? null }, after: { value: stored }, ip }, at));
  }
  await env.DB.batch(stmts);
  return json({ ok: true });
}

export async function listCategories(env: Env, admin: AdminContext): Promise<Response> {
  requirePermission(admin, "categories.manage");
  const rows = await env.DB.prepare("SELECT * FROM categories ORDER BY sort_order").all();
  return json({ categories: rows.results ?? [] });
}

export async function updateCategory(env: Env, admin: AdminContext, actor: SessionUser, id: number, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "categories.manage");
  const cur = await env.DB.prepare("SELECT * FROM categories WHERE id = ?").bind(id).first<any>();
  if (!cur) throw new HttpError(404, "Category not found.", "NOT_FOUND");
  const enabled = body.enabled === undefined ? cur.enabled : body.enabled ? 1 : 0;
  const publishRestricted = body.publishRestricted === undefined ? cur.publish_restricted : body.publishRestricted ? 1 : 0;
  const requiresCompliance = body.requiresCompliance === undefined ? cur.requires_compliance : body.requiresCompliance ? 1 : 0;
  const name = body.name === undefined ? cur.name : asString(body.name, "Name", 2, 60)!;
  const at = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE categories SET name = ?, enabled = ?, publish_restricted = ?, requires_compliance = ?, updated_at = ? WHERE id = ?").bind(name, enabled, publishRestricted, requiresCompliance, at, id),
    auditStmt(env.DB, { actor: actor.id, action: "category.update", entityType: "category", entityId: String(id), before: { enabled: cur.enabled, publish_restricted: cur.publish_restricted, requires_compliance: cur.requires_compliance }, after: { enabled, publishRestricted, requiresCompliance }, ip }, at),
  ]);
  return json({ ok: true });
}

export async function createCategory(env: Env, admin: AdminContext, actor: SessionUser, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "categories.manage");
  const name = asString(body.name, "Name", 2, 60)!;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!slug) throw new HttpError(400, "Name must contain letters or numbers.", "VALIDATION");
  const at = now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO categories (slug, name, sort_order, enabled, publish_restricted, requires_compliance, created_at, updated_at) VALUES (?, ?, 100, 1, ?, ?, ?, ?)")
      .bind(slug, name, body.publishRestricted ? 1 : 0, body.requiresCompliance ? 1 : 0, at, at),
    auditStmt(env.DB, { actor: actor.id, action: "category.create", entityType: "category", entityId: slug, after: { name }, ip }, at),
  ]);
  return json({ ok: true }, 201);
}

export async function listAdmins(env: Env, admin: AdminContext): Promise<Response> {
  requirePermission(admin, "*");
  const rows = await env.DB.prepare("SELECT a.user_id, a.role, a.created_at, a.disabled_at, u.public_id, u.email FROM admin_users a JOIN users u ON u.id = a.user_id ORDER BY a.created_at").all();
  return json({ admins: rows.results ?? [] });
}

export async function upsertAdmin(env: Env, admin: AdminContext, actor: SessionUser, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "*");
  const pid = asString(body.publicId, "User ID", 8, 8)!;
  const role = asEnum(body.role, "Role", ADMIN_ROLES);
  const target = await env.DB.prepare("SELECT id, status FROM users WHERE public_id = ? AND status = 'active'").bind(pid).first<any>();
  if (!target) throw new HttpError(404, "No active account has that User ID.", "NOT_FOUND");
  if (target.id === actor.id) throw new HttpError(400, "You cannot change your own administrator role.", "VALIDATION");
  const at = now();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO admin_users (user_id, role, created_by, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, disabled_at = NULL"
    ).bind(target.id, role, actor.id, at),
    auditStmt(env.DB, { actor: actor.id, action: "admin.grant", entityType: "user", entityId: target.id, after: { role }, ip }, at),
    notifyStmt(env.DB, target.id, "ADMIN_ROLE", "Administrator access updated", `Your administrator role is now ${role}.`, "/admin", at),
  ]);
  return json({ ok: true });
}

export async function disableAdmin(env: Env, admin: AdminContext, actor: SessionUser, userId: string, ip: string): Promise<Response> {
  requirePermission(admin, "*");
  if (userId === actor.id) throw new HttpError(400, "You cannot disable your own administrator access.", "VALIDATION");
  const at = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE admin_users SET disabled_at = ? WHERE user_id = ?").bind(at, userId),
    auditStmt(env.DB, { actor: actor.id, action: "admin.disable", entityType: "user", entityId: userId, ip }, at),
  ]);
  return json({ ok: true });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function bootstrapPasswordRule(v: unknown): string {
  const p = asString(v, "Password", 14, 200)!;
  if (!/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/[0-9]/.test(p) || !/[^A-Za-z0-9]/.test(p)) {
    throw new HttpError(400, "Administrator password must be at least 14 characters and include upper and lower case letters, a number, and a symbol.", "VALIDATION");
  }
  return p;
}

/**
 * Setup state for the first-time administrator page. Determined solely by the
 * existence of an active superadmin in D1 — never by browser state.
 */
export async function setupStatus(env: Env): Promise<Response> {
  const row = await env.DB.prepare("SELECT 1 FROM admin_users WHERE role = 'superadmin' AND disabled_at IS NULL LIMIT 1").first();
  return json({ needsSetup: !row, bootstrapConfigured: !!env.ADMIN_BOOTSTRAP_SECRET });
}

/**
 * One-time bootstrap of the first superadmin. Authenticated by the ADMIN_BOOTSTRAP_SECRET,
 * supplied either in the x-admin-bootstrap-secret header (API clients) or in the
 * bootstrapSecret body field (the /admin/setup page). The secret is never echoed or logged.
 * Once an active superadmin exists, the route returns 404 and cannot create another.
 * An existing account keeps its password; only its email is marked verified.
 */
export async function bootstrapSuperadmin(env: Env, req: Request, body: Record<string, unknown>, ip: string): Promise<Response> {
  const db = env.DB;
  const notFound = () => new HttpError(404, "Not found.", "NOT_FOUND");
  if (!env.ADMIN_BOOTSTRAP_SECRET) throw notFound();
  const existing = await db.prepare("SELECT 1 FROM admin_users WHERE role = 'superadmin' AND disabled_at IS NULL LIMIT 1").first();
  if (existing) throw notFound();
  await rateLimit(db, `bootstrap:ip:${ip}`, 5, 3600);
  const provided = req.headers.get("x-admin-bootstrap-secret") ?? (typeof body.bootstrapSecret === "string" ? body.bootstrapSecret : "");
  if (!(await secretsMatch(provided, env.ADMIN_BOOTSTRAP_SECRET))) {
    throw new HttpError(401, "Bootstrap authorization failed.", "BAD_CREDENTIALS");
  }
  const email = String(body.email ?? "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new HttpError(400, "Enter a valid administrator email address.", "VALIDATION");
  const at = now();
  const user = await db.prepare("SELECT id, status FROM users WHERE email = ?").bind(email).first<{ id: string; status: string }>();
  if (user && user.status !== "active") throw new HttpError(409, "This account cannot be made an administrator.", "ACCOUNT_UNAVAILABLE");
  const { hashPassword } = await import("./lib");
  const stmts: D1PreparedStatement[] = [];
  let userId: string;
  let accountCreated = false;
  if (user) {
    userId = user.id;
    stmts.push(db.prepare("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?").bind(at, at, userId));
  } else {
    const password = bootstrapPasswordRule(body.password);
    userId = uid();
    accountCreated = true;
    const { generatePublicId } = await import("./users");
    const pid = await generatePublicId(db);
    stmts.push(
      db
        .prepare("INSERT INTO users (id, public_id, email, password_hash, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(userId, pid, email, await hashPassword(password), at, at, at)
    );
    stmts.push(db.prepare("INSERT INTO balances (user_id, available_units, reserved_units, updated_at) VALUES (?, 0, 0, ?)").bind(userId, at));
  }
  stmts.push(
    db
      .prepare(
        "INSERT INTO admin_users (user_id, role, created_by, created_at) SELECT ?, 'superadmin', 'bootstrap', ? WHERE NOT EXISTS (SELECT 1 FROM admin_users WHERE role = 'superadmin' AND disabled_at IS NULL)"
      )
      .bind(userId, at)
  );
  const results = await db.batch(stmts);
  const granted = (results[results.length - 1]?.meta?.changes ?? 0) > 0;
  if (!granted) {
    // Lost a race with a concurrent bootstrap. Remove the account this request
    // just created so no orphan account is left behind; a pre-existing account
    // is untouched apart from its email-verified marker.
    if (accountCreated) {
      await db.batch([
        db.prepare("DELETE FROM balances WHERE user_id = ?").bind(userId),
        db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
      ]);
    }
    throw notFound();
  }
  await db.batch([
    auditStmt(db, { actor: userId, action: "admin.bootstrap", entityType: "user", entityId: userId, after: { role: "superadmin", accountCreated }, ip }, at),
  ]);
  return json({ ok: true, message: "Superadmin created. Sign in, then remove ADMIN_BOOTSTRAP_SECRET from Cloudflare Pages." }, 201);
}

const SENDER_KEYS = ["email_from", "email_test_at", "email_test_ok", "email_test_message"];

async function emailStatus(db: D1Database) {
  const rows = await db
    .prepare(`SELECT key, value FROM platform_settings WHERE key IN (${SENDER_KEYS.map(() => "?").join(",")})`)
    .bind(...SENDER_KEYS)
    .all<{ key: string; value: string }>();
  const map: Record<string, string> = Object.fromEntries((rows.results ?? []).map((r) => [r.key, r.value]));
  const cred = await credentialRow(db, "resend");
  return {
    provider: "resend",
    apiKeyConfigured: !!cred,
    apiKeyUpdatedAt: cred?.updated_at ?? null,
    senderAddress: map.email_from ?? "",
    configured: !!cred && !!map.email_from,
    lastTest: map.email_test_at ? { at: Number(map.email_test_at), ok: map.email_test_ok === "true", message: map.email_test_message ?? "" } : null,
  };
}

function parseSender(v: unknown): string {
  const s = asString(v, "Sender address", 3, 200)!.trim();
  if (/[\u0000-\u001f]/.test(s)) throw new HttpError(400, "Sender address contains invalid characters.", "VALIDATION");
  const m = s.match(/^(.*)<([^<>]+)>$/);
  const address = (m ? m[2] : s).trim();
  if (m && (m[1].trim().length > 60 || /["<>]/.test(m[1]))) throw new HttpError(400, "Sender display name is invalid.", "VALIDATION");
  if (address.length > 254 || !EMAIL_RE.test(address)) {
    throw new HttpError(400, "Enter a valid sender address, for example Oddly <noreply@example.com>.", "VALIDATION");
  }
  return s;
}

export async function getEmailConfig(env: Env, admin: AdminContext): Promise<Response> {
  requirePermission(admin, "settings.view");
  return json(await emailStatus(env.DB));
}

export async function saveEmailApiKey(env: Env, admin: AdminContext, actor: SessionUser, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "settings.edit");
  const key = asString(body.apiKey, "API key", 20, 200)!.trim();
  if (!/^re_[A-Za-z0-9_]{16,}$/.test(key)) throw new HttpError(400, "That does not look like a Resend API key.", "VALIDATION");
  const at = now();
  await env.DB.batch([
    await saveCredentialStmt(env, env.DB, "resend", key, actor.id, at),
    auditStmt(env.DB, { actor: actor.id, action: "email.api_key.saved", entityType: "integration", entityId: "resend", after: { apiKeyConfigured: true }, ip }, at),
  ]);
  return json({ ok: true, message: "API key saved and encrypted." });
}

export async function clearEmailApiKey(env: Env, admin: AdminContext, actor: SessionUser, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "settings.edit");
  if (body.confirm !== "REMOVE") throw new HttpError(400, "Type REMOVE to confirm removing the API key.", "CONFIRMATION_REQUIRED");
  const at = now();
  await env.DB.batch([
    deleteCredentialStmt(env.DB, "resend"),
    auditStmt(env.DB, { actor: actor.id, action: "email.api_key.removed", entityType: "integration", entityId: "resend", after: { apiKeyConfigured: false }, ip }, at),
  ]);
  return json({ ok: true, message: "API key removed." });
}

export async function saveEmailSender(env: Env, admin: AdminContext, actor: SessionUser, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "settings.edit");
  const sender = parseSender(body.senderAddress);
  const prev = await env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'email_from'").first<{ value: string }>();
  const at = now();
  await env.DB.batch([
    setPlatformValueStmt(env.DB, "email_from", sender, "string", actor.id, at),
    auditStmt(env.DB, { actor: actor.id, action: "email.sender.changed", entityType: "integration", entityId: "resend", before: { senderAddress: prev?.value ?? "" }, after: { senderAddress: sender }, ip }, at),
  ]);
  return json({ ok: true, message: "Sender address saved." });
}

export async function sendEmailTest(env: Env, admin: AdminContext, actor: SessionUser, ip: string): Promise<Response> {
  requirePermission(admin, "settings.edit");
  await rateLimit(env.DB, `email-test:${actor.id}`, 5, 600);
  const result = await sendEmail(
    env,
    actor.email,
    "Oddly test email",
    "This is a test message from Oddly. If you received it, the configured email provider accepted the request."
  );
  const at = now();
  const ok = result.ok;
  const message = ok ? "Resend accepted the test email. Check the inbox of the signed-in administrator." : result.error ?? "The test email failed.";
  await env.DB.batch([
    setPlatformValueStmt(env.DB, "email_test_at", String(at), "int", actor.id, at),
    setPlatformValueStmt(env.DB, "email_test_ok", ok ? "true" : "false", "bool", actor.id, at),
    setPlatformValueStmt(env.DB, "email_test_message", message, "string", actor.id, at),
    auditStmt(env.DB, { actor: actor.id, action: "email.test", entityType: "integration", entityId: "resend", after: { ok, code: result.code ?? null }, ip }, at),
  ]);
  return json({ ok, message, code: result.code ?? null, at });
}
