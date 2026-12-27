/**
 * Oddly backend — promotional campaign claims.
 * Routes: GET /campaigns (public active list),
 *         POST /campaigns/:id/claim (user),
 *         GET /admin/campaigns, POST /admin/campaigns (admin),
 *         POST /admin/campaigns/:id/pause, POST /admin/campaigns/:id/end
 */

import { Ctx, now, uuid, getRow, allRows, run, clampInt } from "../_lib/core.ts";
import { ApiError, ok, readJson, str, num, cleanText } from "../_lib/http.ts";
import { requireUser, requireAdmin } from "../_lib/auth.ts";
import { buildLedgerStatements } from "../_lib/ledger.ts";
import { audit } from "../_lib/audit.ts";
import { get, post } from "../_lib/router.ts";

function mapCampaign(c: any): any {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    code: c.code,
    credits: c.credits,
    status: c.status,
    maxPerUser: c.max_per_user,
    totalBudget: c.total_budget,
    distributed: c.distributed,
    startsAt: c.starts_at,
    endsAt: c.ends_at,
    claimedBy: c.claimed_by,
  };
}

// ── Public: list active campaigns ────────────────────────────────────────────
get("/campaigns", async (ctx: Ctx) => {
  const rows = await allRows(
    ctx.env.DB,
    `SELECT c.*,
            (SELECT COUNT(*) FROM promotional_claims pc WHERE pc.campaign_id = c.id) AS claimed_by
       FROM promotional_campaigns c
      WHERE c.status = 'active'
        AND (c.starts_at IS NULL OR c.starts_at <= ?)
        AND (c.ends_at IS NULL OR c.ends_at > ?)
      ORDER BY c.created_at DESC LIMIT 20`,
    [now(), now()]
  );
  const items = rows.map(mapCampaign);
  const myClaims = ctx.user
    ? await allRows(ctx.env.DB, "SELECT campaign_id FROM promotional_claims WHERE user_id = ?", [ctx.user.user_id])
    : [];
  const claimed = new Set(myClaims.map((r) => r.campaign_id));
  for (const c of items) c.claimed = claimed.has(c.id);
  return ok({ items });
});

// ── User: claim a campaign ───────────────────────────────────────────────────
post("/campaigns/:id/claim", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const body = await readJson(ctx.request);
  const code = body.code ? str(body.code, { required: true, max: 60, field: "code" }) : null;
  const c = await getRow(ctx.env.DB, "SELECT * FROM promotional_campaigns WHERE id = ?", [ctx.params.id]);
  if (!c) throw new ApiError(404, "campaign_not_found", "Campaign not found");
  if (c.status !== "active") throw new ApiError(409, "campaign_inactive", "Campaign is not active");
  if (c.starts_at && c.starts_at > now()) throw new ApiError(409, "campaign_not_started", "Campaign has not started yet");
  if (c.ends_at && c.ends_at < now()) throw new ApiError(409, "campaign_ended", "Campaign has ended");
  if (c.code && code !== c.code) throw new ApiError(400, "bad_code", "Invalid campaign code");
  if (!c.code && code) throw new ApiError(400, "unexpected_code", "This campaign does not use a code");

  // Per-user cap.
  const myClaims = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM promotional_claims WHERE campaign_id = ? AND user_id = ?", [c.id, u.user_id]);
  if ((myClaims?.n ?? 0) >= c.max_per_user) throw new ApiError(409, "max_claims_reached", "You've already claimed this campaign");

  // Budget check.
  if (c.total_budget !== null && (c.distributed + c.credits) > c.total_budget) {
    throw new ApiError(409, "budget_exhausted", "This campaign has exhausted its budget");
  }

  const nowTs = now();
  const stmts: any[] = [];
  stmts.push(...buildLedgerStatements(ctx.env.DB, [{
    user_id: u.user_id,
    type: "promotional_reward",
    amount: c.credits,
    description: `Claimed promotional campaign ${c.name}`,
    metadata: { campaign_id: c.id },
  }]));
  stmts.push(
    ctx.env.DB
      .prepare(
        `INSERT INTO promotional_claims (id, campaign_id, user_id, amount, code, txn_id, claimed_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(uuid(), c.id, u.user_id, c.credits, code || null, uuid(), nowTs, c.credits_expiry ? nowTs + c.credits_expiry : null)
  );
  stmts.push(
    ctx.env.DB
      .prepare("UPDATE promotional_campaigns SET distributed = distributed + ?, updated_at = ? WHERE id = ?")
      .bind(c.credits, nowTs, c.id)
  );
  await ctx.env.DB.batch(stmts);

  // Notification.
  await run(
    ctx.env.DB,
    `INSERT INTO notifications (id, user_id, type, title, body, link, created_at)
     VALUES (?, ?, 'campaign_claimed', ?, ?, ?, ?)`,
    [uuid(), u.user_id, "Promotional credits received", `You received ${c.credits} credits from ${c.name}`, `/leaderboard`, nowTs]
  ).catch(() => {});

  return ok({ credited: c.credits, campaign: c.name });
}, "user");

// ── Admin: list campaigns ────────────────────────────────────────────────────
get("/admin/campaigns", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const rows = await allRows(
    ctx.env.DB,
    `SELECT c.*, (SELECT COUNT(*) FROM promotional_claims pc WHERE pc.campaign_id = c.id) AS claimed_by
       FROM promotional_campaigns c ORDER BY c.created_at DESC LIMIT 100`
  );
  return ok({ items: rows.map(mapCampaign) });
}, "admin");

// ── Admin: create campaign ───────────────────────────────────────────────────
post("/admin/campaigns", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const name = str(body.name, { min: 1, max: 100, field: "name", required: true });
  const description = cleanText(body.description, 500);
  const code = body.code ? str(body.code, { min: 3, max: 60, field: "code" }).toLowerCase() : null;
  const credits = num(body.credits, { min: 1, max: 1_000_000, integer: true, field: "credits", required: true });
  const totalBudget = body.totalBudget != null ? num(body.totalBudget, { min: 1, max: 10_000_000, integer: true, field: "totalBudget" }) : null;
  const maxPerUser = num(body.maxPerUser ?? 1, { min: 1, max: 100, integer: true, field: "maxPerUser" });
  const startsAt = body.startsAt ? num(body.startsAt, { min: 1, integer: true, field: "startsAt" }) : null;
  const endsAt = body.endsAt ? num(body.endsAt, { min: 1, integer: true, field: "endsAt" }) : null;
  const creditsExpiry = body.creditsExpiry ? num(body.creditsExpiry, { min: 60, max: 60 * 60 * 24 * 365, integer: true, field: "creditsExpiry" }) : null;

  if (startsAt && endsAt && startsAt >= endsAt) throw new ApiError(400, "bad_window", "startsAt must be before endsAt");

  if (code) {
    const existing = await getRow(ctx.env.DB, "SELECT id FROM promotional_campaigns WHERE code = ?", [code]);
    if (existing) throw new ApiError(409, "code_taken", "Campaign code already exists");
  }

  const id = uuid();
  await run(
    ctx.env.DB,
    `INSERT INTO promotional_campaigns (id, name, description, code, credits, status, max_per_user, total_budget, distributed, starts_at, ends_at, credits_expiry, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
    [id, name, description || null, code, credits, maxPerUser, totalBudget, startsAt, endsAt, creditsExpiry, admin.user_id, now(), now()]
  );
  await audit(ctx.env.DB, admin.user_id, "campaign_created", { targetType: "campaign", targetId: id, newValue: { name, credits }, ip: ctx.ip });
  const c = await getRow(ctx.env.DB, "SELECT * FROM promotional_campaigns WHERE id = ?", [id]);
  return ok(mapCampaign(c));
}, "admin");

// ── Admin: pause / end ───────────────────────────────────────────────────────
post("/admin/campaigns/:id/pause", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const c = await getRow(ctx.env.DB, "SELECT * FROM promotional_campaigns WHERE id = ?", [ctx.params.id]);
  if (!c) throw new ApiError(404, "campaign_not_found", "Campaign not found");
  await run(ctx.env.DB, "UPDATE promotional_campaigns SET status = ?, updated_at = ? WHERE id = ?", [c.status === "paused" ? "active" : "paused", now(), c.id]);
  await audit(ctx.env.DB, admin.user_id, "campaign_pause_toggled", { targetType: "campaign", targetId: c.id, ip: ctx.ip });
  return ok({ status: c.status === "paused" ? "active" : "paused" });
}, "admin");

post("/admin/campaigns/:id/end", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const c = await getRow(ctx.env.DB, "SELECT * FROM promotional_campaigns WHERE id = ?", [ctx.params.id]);
  if (!c) throw new ApiError(404, "campaign_not_found", "Campaign not found");
  await run(ctx.env.DB, "UPDATE promotional_campaigns SET status = 'ended', updated_at = ? WHERE id = ?", [now(), c.id]);
  await audit(ctx.env.DB, admin.user_id, "campaign_ended", { targetType: "campaign", targetId: c.id, ip: ctx.ip });
  return ok({ status: "ended" });
}, "admin");
