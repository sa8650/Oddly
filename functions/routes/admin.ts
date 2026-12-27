/**
 * Oddly backend — admin console.
 * Routes: /admin/dashboard, /admin/users, /admin/users/:id (GET),
 *         /admin/users/:id/(suspend|unsuspend|trading-restriction|transfer-restriction|adjust|delete),
 *         /admin/users/:id/(promote|demote), /admin/categories (GET/POST),
 *         /admin/categories/:id (PUT/DELETE), /admin/settings (GET/PUT),
 *         /admin/audit (GET), /health (GET)
 */

import { Ctx, now, uuid, getRow, allRows, run, paginate, pageEnvelope, clampInt } from "../_lib/core.ts";
import { ApiError, ok, readJson, str, num, cleanText } from "../_lib/http.ts";
import { requireUser, requireAdmin } from "../_lib/auth.ts";
import { audit } from "../_lib/audit.ts";
import { getSetting, setSetting, getSettingNumber } from "../_lib/settings.ts";
import { buildLedgerStatements } from "../_lib/ledger.ts";
import { get, post, put, del } from "../_lib/router.ts";

// ── Health (public) ──────────────────────────────────────────────────────────
get("/health", async () => {
  return ok({ status: "ok", time: now() });
}, "public");

// ── Dashboard ────────────────────────────────────────────────────────────────
get("/admin/dashboard", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const totalUsers = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM users WHERE status != 'deleted'");
  const verified = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM users WHERE status != 'deleted' AND email_verified = 1");
  const active = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM users WHERE status = 'active'");
  const suspended = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'");
  const deleted = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM users WHERE status = 'deleted'");
  const totalMarkets = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM markets");
  const open = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM markets WHERE status = 'open'");
  const closed = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM markets WHERE status IN ('closed','pending_resolution')");
  const resolved = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM markets WHERE status = 'resolved'");
  const cancelled = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM markets WHERE status = 'cancelled'");
  const pending = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM markets WHERE status = 'pending_approval'");
  const totalVolume = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(volume_total), 0) AS n FROM markets");
  const outstanding = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(balance), 0) AS n FROM user_balances");
  const promoDistributed = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(amount), 0) AS n FROM credit_ledger WHERE type IN ('signup_reward','promotional_reward') AND amount > 0");
  const reports = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM comment_reports WHERE status = 'pending'");
  const openOrders = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM orders WHERE status IN ('open','partial')");
  const recentUsers = await allRows(ctx.env.DB, "SELECT user_id, email, created_at FROM users WHERE status != 'deleted' ORDER BY created_at DESC LIMIT 5");

  return ok({
    users: { total: totalUsers?.n || 0, verified: verified?.n || 0, active: active?.n || 0, suspended: suspended?.n || 0, deleted: deleted?.n || 0 },
    markets: { total: totalMarkets?.n || 0, open: open?.n || 0, closed: closed?.n || 0, resolved: resolved?.n || 0, cancelled: cancelled?.n || 0, pendingApproval: pending?.n || 0 },
    volume: { total: totalVolume?.n || 0 },
    credits: { outstanding: outstanding?.n || 0, promotionalDistributed: promoDistributed?.n || 0 },
    community: { pendingReports: reports?.n || 0, openOrders: openOrders?.n || 0 },
    recentUsers,
  });
}, "admin");

// ── Users: list ──────────────────────────────────────────────────────────────
get("/admin/users", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const q = (ctx.url.searchParams.get("q") || "").trim();
  const status = (ctx.url.searchParams.get("status") || "").toLowerCase();
  const page = clampInt(parseInt(ctx.url.searchParams.get("page") || "1", 10), 1, 10000);
  const pageSize = clampInt(parseInt(ctx.url.searchParams.get("pageSize") || "20", 10), 1, 50);
  const { page: p, pageSize: ps, offset } = paginate({ page, pageSize, max: 50 });
  const conditions: string[] = ["1=1"];
  const params: any[] = [];
  if (status) { conditions.push("u.status = ?"); params.push(status); }
  if (q) {
    conditions.push("(u.user_id LIKE ? OR u.email LIKE ? OR p.username LIKE ? OR p.display_name LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const total = await getRow(ctx.env.DB, `SELECT COUNT(*) AS n FROM users u LEFT JOIN user_profiles p ON p.user_id = u.user_id WHERE ${conditions.join(" AND ")}`, params);
  const rows = await allRows(
    ctx.env.DB,
    `SELECT u.user_id, u.email, u.email_verified, u.status, u.created_at, u.last_login_at, u.login_count,
            p.username, p.display_name, p.avatar_url,
            b.balance, b.total_earned
       FROM users u
       LEFT JOIN user_profiles p ON p.user_id = u.user_id
       LEFT JOIN user_balances b ON b.user_id = u.user_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
    [...params, ps, offset]
  );
  return ok(pageEnvelope(rows, p, ps, total?.n || 0));
}, "admin");

// ── Users: detail ────────────────────────────────────────────────────────────
get("/admin/users/:id", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const id = ctx.params.id;
  const user = await getRow(
    ctx.env.DB,
    `SELECT u.*, p.display_name, p.username, p.bio, p.avatar_url, p.location, p.website, p.privacy_profile,
            b.balance, b.total_earned, b.total_spent, b.lifetime_volume,
            a.role AS admin_role
       FROM users u
       LEFT JOIN user_profiles p ON p.user_id = u.user_id
       LEFT JOIN user_balances b ON b.user_id = u.user_id
       LEFT JOIN admin_users a ON a.user_id = u.user_id
      WHERE u.user_id = ?`,
    [id]
  );
  if (!user) throw new ApiError(404, "user_not_found", "User not found");
  const ledger = await allRows(ctx.env.DB, "SELECT * FROM credit_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 20", [id]);
  const positions = await allRows(ctx.env.DB, "SELECT * FROM positions WHERE user_id = ? AND status = 'open' LIMIT 20", [id]);
  const recentActivity = await allRows(ctx.env.DB, "SELECT * FROM user_activity WHERE user_id = ? ORDER BY created_at DESC LIMIT 10", [id]);
  return ok({ user: { ...user, password_hash: undefined, password_salt: undefined }, ledger, positions: positions.map((p) => ({ ...p, shares: Number(p.shares) / 1_000_000 })), recentActivity });
}, "admin");

// ── Users: suspend / unsuspend ───────────────────────────────────────────────
post("/admin/users/:id/suspend", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const body = await readJson(ctx.request);
  const reason = cleanText(body.reason, 300) || "No reason provided";
  const u = await getRow(ctx.env.DB, "SELECT * FROM users WHERE user_id = ?", [id]);
  if (!u) throw new ApiError(404, "user_not_found", "User not found");
  if (u.status === "deleted") throw new ApiError(409, "bad_status", "User is deleted");
  await run(ctx.env.DB, "UPDATE users SET status = 'suspended', suspended_at = ?, suspended_reason = ?, updated_at = ? WHERE user_id = ?", [now(), reason, now(), id]);
  await run(ctx.env.DB, "UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [now(), id]);
  await audit(ctx.env.DB, admin.user_id, "user_suspended", { targetType: "user", targetId: id, reason, ip: ctx.ip });
  return ok({ suspended: true });
}, "admin");

post("/admin/users/:id/unsuspend", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const u = await getRow(ctx.env.DB, "SELECT * FROM users WHERE user_id = ?", [id]);
  if (!u) throw new ApiError(404, "user_not_found", "User not found");
  if (u.status !== "suspended") throw new ApiError(409, "bad_status", "User is not suspended");
  await run(ctx.env.DB, "UPDATE users SET status = 'active', suspended_at = NULL, suspended_reason = NULL, updated_at = ? WHERE user_id = ?", [now(), id]);
  await audit(ctx.env.DB, admin.user_id, "user_unsuspended", { targetType: "user", targetId: id, ip: ctx.ip });
  return ok({ unsuspended: true });
}, "admin");

// ── Trading restriction ──────────────────────────────────────────────────────
post("/admin/users/:id/trading-restriction", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const body = await readJson(ctx.request);
  const reason = cleanText(body.reason, 300);
  const restricted = !!body.restricted;
  const u = await getRow(ctx.env.DB, "SELECT * FROM users WHERE user_id = ?", [id]);
  if (!u) throw new ApiError(404, "user_not_found", "User not found");
  await run(ctx.env.DB, "UPDATE users SET trading_restricted = ?, updated_at = ? WHERE user_id = ?", [restricted ? 1 : 0, now(), id]);
  await audit(ctx.env.DB, admin.user_id, restricted ? "trading_restricted" : "trading_unrestricted", { targetType: "user", targetId: id, reason, ip: ctx.ip });
  return ok({ trading_restricted: restricted });
}, "admin");

// ── Transfer restriction ─────────────────────────────────────────────────────
post("/admin/users/:id/transfer-restriction", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const body = await readJson(ctx.request);
  const reason = cleanText(body.reason, 300);
  const restricted = !!body.restricted;
  const u = await getRow(ctx.env.DB, "SELECT * FROM users WHERE user_id = ?", [id]);
  if (!u) throw new ApiError(404, "user_not_found", "User not found");
  await run(ctx.env.DB, "UPDATE users SET transfers_restricted = ?, updated_at = ? WHERE user_id = ?", [restricted ? 1 : 0, now(), id]);
  await audit(ctx.env.DB, admin.user_id, restricted ? "transfers_restricted" : "transfers_unrestricted", { targetType: "user", targetId: id, reason, ip: ctx.ip });
  return ok({ transfers_restricted: restricted });
}, "admin");

// ── Credit adjustment (requires reason + audit) ──────────────────────────────
post("/admin/users/:id/adjust", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const body = await readJson(ctx.request);
  const amount = num(body.amount, { integer: true, field: "amount", required: true });
  const reason = cleanText(body.reason, 300);
  if (!reason || reason.length < 5) throw new ApiError(400, "reason_required", "A reason (≥5 chars) is required for credit adjustments");
  if (amount === 0) throw new ApiError(400, "bad_amount", "amount must be non-zero");
  const u = await getRow(ctx.env.DB, "SELECT * FROM users WHERE user_id = ?", [id]);
  if (!u) throw new ApiError(404, "user_not_found", "User not found");
  if (u.status === "deleted") throw new ApiError(409, "bad_status", "Cannot adjust deleted user");
  const balance = await getRow(ctx.env.DB, "SELECT balance FROM user_balances WHERE user_id = ?", [id]);
  const cur = balance?.balance ?? 0;
  if (amount < 0 && cur + amount < 0) throw new ApiError(400, "insufficient_funds", "Adjustment would make balance negative");
  const stmts: any[] = [];
  stmts.push(...buildLedgerStatements(ctx.env.DB, [{
    user_id: id,
    type: "admin_adjustment",
    amount,
    description: `Admin adjustment (${reason})`,
    metadata: { admin_id: admin.user_id, reason },
  }]));
  await ctx.env.DB.batch(stmts);
  await audit(ctx.env.DB, admin.user_id, "credits_adjusted", {
    targetType: "user", targetId: id,
    prevValue: cur, newValue: cur + amount, reason, ip: ctx.ip,
  });
  return ok({ adjusted: true, amount, newBalance: cur + amount });
}, "admin");

// ── Delete user (soft) ───────────────────────────────────────────────────────
post("/admin/users/:id/delete", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  if (ctx.user?.role !== "super_admin") throw new ApiError(403, "forbidden", "Only super admins may delete accounts");
  const id = ctx.params.id;
  const u = await getRow(ctx.env.DB, "SELECT * FROM users WHERE user_id = ?", [id]);
  if (!u) throw new ApiError(404, "user_not_found", "User not found");
  if (id === admin.user_id) throw new ApiError(400, "self_delete", "You cannot delete yourself");
  await run(ctx.env.DB, "UPDATE users SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE user_id = ?", [now(), now(), id]);
  await run(ctx.env.DB, "UPDATE user_sessions SET revoked_at = ? WHERE user_id = ?", [now(), id]);
  await audit(ctx.env.DB, admin.user_id, "user_deleted", { targetType: "user", targetId: id, ip: ctx.ip });
  return ok({ deleted: true });
}, "admin");

// ── Promote / demote admins ──────────────────────────────────────────────────
post("/admin/users/:id/promote", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  if (admin.role !== "super_admin") throw new ApiError(403, "forbidden", "Only super admins may promote");
  const body = await readJson(ctx.request);
  const role = String(body.role || "").toLowerCase();
  if (!["admin", "moderator"].includes(role)) throw new ApiError(400, "bad_role", "role must be admin or moderator");
  const id = ctx.params.id;
  const u = await getRow(ctx.env.DB, "SELECT user_id, status FROM users WHERE user_id = ?", [id]);
  if (!u) throw new ApiError(404, "user_not_found", "User not found");
  if (u.status !== "active") throw new ApiError(409, "bad_status", "User must be active to be promoted");
  await run(
    ctx.env.DB,
    `INSERT INTO admin_users (user_id, role, created_by, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, created_by = excluded.created_by`,
    [id, role, admin.user_id, now()]
  );
  await audit(ctx.env.DB, admin.user_id, "user_promoted", { targetType: "user", targetId: id, newValue: role, ip: ctx.ip });
  return ok({ promoted: true, role });
}, "admin");

post("/admin/users/:id/demote", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  if (admin.role !== "super_admin") throw new ApiError(403, "forbidden", "Only super admins may demote");
  const id = ctx.params.id;
  if (id === admin.user_id) throw new ApiError(400, "self_demote", "You cannot demote yourself");
  await run(ctx.env.DB, "DELETE FROM admin_users WHERE user_id = ?", [id]);
  await audit(ctx.env.DB, admin.user_id, "user_demoted", { targetType: "user", targetId: id, ip: ctx.ip });
  return ok({ demoted: true });
}, "admin");

// ── Categories ───────────────────────────────────────────────────────────────
get("/admin/categories", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const rows = await allRows(ctx.env.DB, "SELECT * FROM categories ORDER BY sort_order ASC");
  return ok({ items: rows });
}, "admin");

post("/admin/categories", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const slug = String(body.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40);
  if (!slug) throw new ApiError(400, "bad_slug", "slug required");
  const name = str(body.name, { min: 1, max: 60, field: "name", required: true });
  const description = cleanText(body.description, 300);
  const color = str(body.color || "#3b82f6", { max: 20 });
  const icon = str(body.icon || "", { max: 60 });
  const sortOrder = num(body.sortOrder ?? 0, { integer: true, min: 0, max: 10000, field: "sortOrder" });
  const isRestricted = !!body.isRestricted;
  const existing = await getRow(ctx.env.DB, "SELECT slug FROM categories WHERE slug = ?", [slug]);
  if (existing) throw new ApiError(409, "category_exists", "Category already exists");
  await run(
    ctx.env.DB,
    `INSERT INTO categories (slug, name, description, color, icon, is_restricted, is_active, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    [slug, name, description || null, color, icon || null, isRestricted ? 1 : 0, sortOrder, now(), now()]
  );
  await audit(ctx.env.DB, admin.user_id, "category_created", { targetType: "category", targetId: slug, newValue: { name }, ip: ctx.ip });
  return ok({ created: true, slug });
}, "admin");

put("/admin/categories/:id", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const slug = ctx.params.id;
  const body = await readJson(ctx.request);
  const updates: string[] = ["updated_at = ?"];
  const params: any[] = [now()];
  if (body.name !== undefined) { updates.push("name = ?"); params.push(str(body.name, { min: 1, max: 60, required: true })); }
  if (body.description !== undefined) { updates.push("description = ?"); params.push(cleanText(body.description, 300) || null); }
  if (body.color !== undefined) { updates.push("color = ?"); params.push(str(body.color, { min: 3, max: 20, required: true })); }
  if (body.icon !== undefined) { updates.push("icon = ?"); params.push(str(body.icon, { max: 60 })); }
  if (body.sortOrder !== undefined) { updates.push("sort_order = ?"); params.push(num(body.sortOrder, { integer: true, min: 0, max: 10000, field: "sortOrder" })); }
  if (body.isRestricted !== undefined) { updates.push("is_restricted = ?"); params.push(body.isRestricted ? 1 : 0); }
  if (body.isActive !== undefined) { updates.push("is_active = ?"); params.push(body.isActive ? 1 : 0); }
  params.push(slug);
  await run(ctx.env.DB, `UPDATE categories SET ${updates.join(", ")} WHERE slug = ?`, params);
  await audit(ctx.env.DB, admin.user_id, "category_updated", { targetType: "category", targetId: slug, ip: ctx.ip });
  return ok({ updated: true });
}, "admin");

del("/admin/categories/:id", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const slug = ctx.params.id;
  await run(ctx.env.DB, "UPDATE categories SET is_active = 0, updated_at = ? WHERE slug = ?", [now(), slug]);
  await audit(ctx.env.DB, admin.user_id, "category_deactivated", { targetType: "category", targetId: slug, ip: ctx.ip });
  return ok({ deactivated: true });
}, "admin");

// ── Settings ─────────────────────────────────────────────────────────────────
get("/admin/settings", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const rows = await allRows(ctx.env.DB, "SELECT * FROM platform_settings ORDER BY key ASC");
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  return ok({ settings: map });
}, "admin");

put("/admin/settings", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const key = str(body.key, { min: 1, max: 80, field: "key", required: true });
  const value = body.value;
  // Whitelist of keys admins may change from the console.
  const writable = new Set([
    "maintenance_mode", "registration_enabled", "signup_credits_enabled", "default_signup_credits",
    "max_promo_credits", "transfers_enabled", "transfer_max_amount", "transfer_fee_bps",
    "market_fee_bps", "site_name", "default_liquidity_credits", "min_age", "allowed_countries",
    "compliance_config", "compliance_auto_publish_restricted",
  ]);
  if (!writable.has(key)) throw new ApiError(400, "not_writable", `Setting '${key}' cannot be changed from the console`);
  const normalized = typeof value === "string" ? value : String(value);
  await setSetting(ctx.env.DB, key, normalized, admin.user_id);
  await audit(ctx.env.DB, admin.user_id, "setting_changed", { targetType: "setting", targetId: key, newValue: normalized, ip: ctx.ip });
  return ok({ updated: true, key, value: normalized });
}, "admin");

// ── Audit logs (list) ───────────────────────────────────────────────────────
get("/admin/audit", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const page = clampInt(parseInt(ctx.url.searchParams.get("page") || "1", 10), 1, 10000);
  const pageSize = clampInt(parseInt(ctx.url.searchParams.get("pageSize") || "25", 10), 1, 50);
  const { page: p, pageSize: ps, offset } = paginate({ page, pageSize, max: 50 });
  const total = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM admin_audit_logs");
  const rows = await allRows(
    ctx.env.DB,
    `SELECT a.*, u.username AS admin_username
       FROM admin_audit_logs a
       LEFT JOIN user_profiles u ON u.user_id = a.admin_user_id
      ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    [ps, offset]
  );
  return ok(pageEnvelope(rows, p, ps, total?.n || 0));
}, "admin");

// ── Credits distribution summary ─────────────────────────────────────────────
get("/admin/credits", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const signup = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(amount), 0) AS n, COUNT(*) AS cnt FROM credit_ledger WHERE type = 'signup_reward' AND amount > 0");
  const promo = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(amount), 0) AS n, COUNT(*) AS cnt FROM credit_ledger WHERE type = 'promotional_reward' AND amount > 0");
  const adjusted = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(amount), 0) AS n, COUNT(*) AS cnt FROM credit_ledger WHERE type = 'admin_adjustment'");
  const outstanding = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(balance), 0) AS n FROM user_balances");
  const totalEarned = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(total_earned), 0) AS n FROM user_balances");
  const claims = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM promotional_claims");
  const totalClaims = await getRow(ctx.env.DB, "SELECT COALESCE(SUM(amount), 0) AS n FROM promotional_claims");
  return ok({
    signupReward: { credits: signup?.n || 0, count: signup?.cnt || 0 },
    promotional: { credits: promo?.n || 0, count: promo?.cnt || 0, claims: claims?.n || 0, claimsCredits: totalClaims?.n || 0 },
    adminAdjustments: { credits: adjusted?.n || 0, count: adjusted?.cnt || 0 },
    outstanding: outstanding?.n || 0,
    totalEarned: totalEarned?.n || 0,
  });
}, "admin");
