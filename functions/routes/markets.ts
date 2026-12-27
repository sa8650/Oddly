/**
 * Oddly backend — markets: discovery, detail, chart history, categories,
 * and admin lifecycle (create, submit, approve, reject, pause, resume, close,
 * dispute, reopen, resolve, cancel, delete).
 */

import { Ctx, now, uuid, getRow, allRows, run, paginate, pageEnvelope, clampInt } from "../_lib/core.ts";
import { ApiError, ok, readJson, str, num, cleanText, bool } from "../_lib/http.ts";
import { requireAdmin } from "../_lib/auth.ts";
import { cancelMarket, resolveMarket } from "../_lib/settlement.ts";
import { audit } from "../_lib/audit.ts";
import { initialReserves } from "../../shared/market-engine.ts";
import { get, post, del } from "../_lib/router.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

function mapMarket(row: any): any {
  const cat = row.category_name ? { slug: row.category_slug, name: row.category_name, color: row.cat_color } : { slug: row.category_slug, name: row.category_slug, color: "#64748b" };
  const curYes = row.price_yes ?? row.cur_price_yes ?? 5000;
  const curNo = row.price_no ?? row.cur_price_no ?? 5000;
  return {
    id: row.id,
    question: row.question,
    shortDescription: row.short_description,
    description: row.description,
    resolutionCriteria: row.resolution_criteria,
    resolutionSource: row.resolution_source,
    imageUrl: row.image_url,
    bannerUrl: row.banner_url,
    jurisdiction: row.jurisdiction,
    complianceStatus: row.compliance_status,
    status: row.status,
    outcome: row.outcome,
    category: cat,
    liquidity: row.liquidity,
    volumeTotal: row.volume_total,
    volumeYes: row.volume_yes,
    volumeNo: row.volume_no,
    participants: row.participants_count,
    comments: row.comments_count,
    yesPriceBps: curYes,
    noPriceBps: curNo,
    yesPct: Math.round((curYes / 100) * 10) / 10,
    noPct: Math.round((curNo / 100) * 10) / 10,
    change24hBps: row.hist_price_yes != null ? curYes - row.hist_price_yes : 0,
    closesAt: row.closes_at,
    createdAt: row.created_at,
    openedAt: row.opened_at,
    resolvedAt: row.resolved_at,
    resolutionExplanation: row.resolution_explanation,
    resolutionEvidence: row.resolution_evidence,
  };
}

// ── Public: list markets ─────────────────────────────────────────────────────
get("/markets", async (ctx: Ctx) => {
  const status = (ctx.url.searchParams.get("status") || "open").toLowerCase();
  const search = (ctx.url.searchParams.get("q") || "").trim();
  const category = (ctx.url.searchParams.get("category") || "all").toLowerCase();
  const sort = (ctx.url.searchParams.get("sort") || "trending").toLowerCase(); // trending|volume|newest|closing|change|comments
  const page = clampInt(parseInt(ctx.url.searchParams.get("page") || "1", 10), 1, 10000);
  const pageSize = clampInt(parseInt(ctx.url.searchParams.get("pageSize") || "18", 10), 1, 50);
  const { page: p, pageSize: ps, offset } = paginate({ page, pageSize, max: 50 });

  const conditions: string[] = ["1=1"];
  const params: any[] = [];
  if (status === "open") conditions.push("m.status IN ('open','paused')");
  else if (status === "closed") conditions.push("m.status IN ('closed','pending_resolution')");
  else if (status === "resolved") conditions.push("m.status = 'resolved'");
  else if (status === "cancelled") conditions.push("m.status = 'cancelled'");
  else if (status !== "all") { conditions.push("m.status = ?"); params.push(status); }
  if (category && category !== "all") { conditions.push("m.category_slug = ?"); params.push(category); }
  if (search) {
    conditions.push("(m.question LIKE ? OR m.short_description LIKE ?)");
    const like = `%${search}%`;
    params.push(like, like);
  }

  const nowTs = now();
  let orderBy = "m.volume_total DESC, m.created_at DESC";
  if (sort === "newest") orderBy = "m.created_at DESC";
  else if (sort === "closing") orderBy = "m.closes_at ASC";
  else if (sort === "comments") orderBy = "m.comments_count DESC";
  else if (sort === "volume") orderBy = "m.volume_total DESC, m.created_at DESC";
  else if (sort === "change") orderBy = "m.volume_total DESC"; // placeholder replaced below

  const since = nowTs - 86400;
  const total = await getRow(
    ctx.env.DB,
    `SELECT COUNT(*) AS n FROM markets m WHERE ${conditions.join(" AND ")}`,
    params
  );

  const rows = await allRows(
    ctx.env.DB,
    `SELECT m.*,
            cat.name AS category_name, cat.color AS cat_color,
            p.price_yes AS cur_price_yes, p.price_no AS cur_price_no,
            COALESCE(p.price_yes, 5000) AS price_yes,
            COALESCE(p.price_no, 5000) AS price_no,
            (SELECT price_yes FROM market_price_history WHERE market_id = m.id AND timestamp <= ? ORDER BY timestamp DESC LIMIT 1) AS hist_price_yes
       FROM markets m
       JOIN categories cat ON cat.slug = m.category_slug
       LEFT JOIN market_prices p ON p.market_id = m.id
       WHERE ${conditions.join(" AND ")}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`,
    [...params, since, ps, offset]
  );

  let items = rows.map(mapMarket);
  if (sort === "change") {
    items = items.sort((a, b) => Math.abs(b.change24hBps) - Math.abs(a.change24hBps));
  }

  return ok(pageEnvelope(items, p, ps, total?.n || 0));
});

// ── Public: market detail ────────────────────────────────────────────────────
get("/markets/:id", async (ctx: Ctx) => {
  const id = ctx.params.id;
  const market = await getRow(
    ctx.env.DB,
    `SELECT m.*, cat.name AS category_name, cat.slug AS category_slug, cat.color AS cat_color,
            p.price_yes, p.price_no, p.last_trade_at
       FROM markets m
       JOIN categories cat ON cat.slug = m.category_slug
       LEFT JOIN market_prices p ON p.market_id = m.id
      WHERE m.id = ?`,
    [id]
  );
  if (!market) throw new ApiError(404, "market_not_found", "Market not found");

  const posCount = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM positions WHERE market_id = ? AND status = 'open'", [id]);
  const resolution = await getRow(ctx.env.DB, "SELECT outcome, resolved_by, explanation, evidence_url, created_at FROM market_resolutions WHERE market_id = ? ORDER BY created_at DESC LIMIT 1", [id]);
  const mapped = mapMarket(market);
  mapped.participants = posCount?.n || market.participants_count || 0;
  mapped.resolution = resolution || null;

  // Current user's position + open orders.
  let myPositions: any[] = [];
  let myOrders: any[] = [];
  if (ctx.user) {
    myPositions = await allRows(ctx.env.DB, "SELECT * FROM positions WHERE user_id = ? AND market_id = ?", [ctx.user.user_id, id]);
    myOrders = await allRows(ctx.env.DB, "SELECT * FROM orders WHERE user_id = ? AND market_id = ? AND status IN ('open','partial')", [ctx.user.user_id, id]);
    mapped.myPositions = myPositions.map((p) => ({
      side: p.side,
      shares: Number(p.shares) / 1_000_000,
      avgPriceBps: p.avg_price_bps,
      realizedCredits: p.realized_credits,
      status: p.status,
    }));
    mapped.myOrders = myOrders.map((o) => ({
      id: o.id, side: o.side, action: o.action, type: o.type, status: o.status,
      quantity: Number(o.quantity) / 1_000_000, filledQuantity: Number(o.filled_quantity) / 1_000_000,
      filledCredits: o.filled_credits, limitPriceBps: o.limit_price_bps, createdAt: o.created_at,
    }));
  }

  return ok(mapped);
}, "public");

// ── Public: price history for charts ─────────────────────────────────────────
get("/markets/:id/history", async (ctx: Ctx) => {
  const id = ctx.params.id;
  const rangeKey = (ctx.url.searchParams.get("range") || "1D").toUpperCase();
  const nowTs = now();
  const ranges: Record<string, number> = {
    "1H": 3600, "6H": 21600, "1D": 86400, "1W": 604800, "1M": 2592000, "ALL": 0,
  };
  const cutoff = ranges[rangeKey] === undefined ? 86400 : nowTs - ranges[rangeKey];
  const rows = await allRows(
    ctx.env.DB,
    `SELECT timestamp, price_yes, price_no FROM market_price_history
      WHERE market_id = ? AND timestamp >= ?
      ORDER BY timestamp ASC LIMIT 1000`,
    [id, ranges[rangeKey] === 0 ? 0 : cutoff]
  );
  return ok({ points: rows.map((r) => ({ t: r.timestamp, yes: r.price_yes, no: r.price_no })) });
}, "public");

// ── Public: categories ───────────────────────────────────────────────────────
get("/markets/categories", async (ctx: Ctx) => {
  const rows = await allRows(
    ctx.env.DB,
    `SELECT c.*, (SELECT COUNT(*) FROM markets m WHERE m.category_slug = c.slug AND m.status = 'open') AS open_markets
       FROM categories c WHERE c.is_active = 1 ORDER BY c.sort_order ASC`
  );
  return ok({
    items: rows.map((r) => ({
      slug: r.slug, name: r.name, color: r.color, icon: r.icon,
      restricted: !!r.is_restricted, openMarkets: r.open_markets,
    })),
  });
}, "public");

// ── Admin: list markets for moderation ───────────────────────────────────────
get("/admin/markets", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const status = (ctx.url.searchParams.get("status") || "").toLowerCase();
  const conditions = ["1=1"];
  const params: any[] = [];
  if (status) { conditions.push("m.status = ?"); params.push(status); }
  const rows = await allRows(
    ctx.env.DB,
    `SELECT m.*, cat.name AS category_name, cat.slug AS category_slug, cat.color AS cat_color
       FROM markets m JOIN categories cat ON cat.slug = m.category_slug
      WHERE ${conditions.join(" AND ")}
      ORDER BY m.created_at DESC LIMIT 100`,
    params
  );
  return ok({ items: rows.map(mapMarket) });
}, "admin");

// ── Admin: create market (draft) ─────────────────────────────────────────────
post("/markets", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const question = str(body.question, { min: 10, max: 300, field: "question", required: true });
  const shortDescription = cleanText(body.shortDescription, 200);
  const description = cleanText(body.description, 5000);
  const resolutionCriteria = cleanText(body.resolutionCriteria, 1000);
  const resolutionSource = cleanText(body.resolutionSource, 300);
  const categorySlug = str(body.categorySlug, { min: 1, max: 60, field: "categorySlug", required: true });
  const jurisdiction = cleanText(body.jurisdiction, 80);
  const complianceStatus = (["none", "flagged", "approved", "rejected"].includes(body.complianceStatus) ? body.complianceStatus : "none");
  const liquidity = num(body.liquidity ?? 20000, { min: 1000, max: 1_000_000_000, integer: true, field: "liquidity" });
  const feeBps = num(body.feeBps ?? 0, { min: 0, max: 1000, integer: true, field: "feeBps" });
  const minOrder = num(body.minOrderCredits ?? 10, { min: 1, max: 1_000_000, integer: true, field: "minOrderCredits" });
  const maxOrder = num(body.maxOrderCredits ?? 1_000_000, { min: 1, max: 100_000_000, integer: true, field: "maxOrderCredits" });
  if (maxOrder < minOrder) throw new ApiError(400, "bad_max_order", "maxOrderCredits must be ≥ minOrderCredits");

  const closesAt = body.closesAt ? num(body.closesAt, { min: 1, integer: true, field: "closesAt" }) : null;
  if (closesAt && closesAt < now() + 60) throw new ApiError(400, "bad_closes_at", "closesAt must be in the future");
  if (closesAt && closesAt > now() + 60 * 60 * 24 * 365 * 5) throw new ApiError(400, "bad_closes_at", "closesAt too far in the future");

  const cat = await getRow(ctx.env.DB, "SELECT * FROM categories WHERE slug = ? AND is_active = 1", [categorySlug]);
  if (!cat) throw new ApiError(404, "category_not_found", "Unknown category");

  const autoPublish = bool(body.autoPublish) && admin.role === "super_admin";

  const id = uuid();
  const status = autoPublish ? "open" : "draft";
  await run(
    ctx.env.DB,
    `INSERT INTO markets (id, creator_id, category_slug, question, short_description, description, resolution_criteria, resolution_source, image_url, banner_url, status, jurisdiction, compliance_status, liquidity, collateral, volume_total, volume_yes, volume_no, participants_count, comments_count, fee_bps, min_order_credits, max_order_credits, created_at, updated_at, closes_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      admin.user_id,
      categorySlug,
      question,
      shortDescription || null,
      description || null,
      resolutionCriteria || null,
      resolutionSource || null,
      cleanText(body.imageUrl, 500) || null,
      cleanText(body.bannerUrl, 500) || null,
      status,
      jurisdiction || null,
      complianceStatus,
      liquidity,
      feeBps,
      minOrder,
      maxOrder,
      now(),
      now(),
      closesAt,
    ]
  );

  if (status === "open") {
    await publishMarket(ctx.env.DB, id);
    await audit(ctx.env.DB, admin.user_id, "market_published", { targetType: "market", targetId: id, reason: "autoPublish", ip: ctx.ip });
  } else {
    await audit(ctx.env.DB, admin.user_id, "market_created", { targetType: "market", targetId: id, newValue: { status, categorySlug }, ip: ctx.ip });
  }

  const market = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  return ok(mapMarket(market));
});

// ── Admin: lifecycle actions ─────────────────────────────────────────────────

const ADMIN_OPEN_TRANSITIONS = new Set(["draft", "pending_approval"]);

async function publishMarket(db: D1Database, id: string): Promise<void> {
  const market = await getRow(db, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!market) throw new ApiError(404, "market_not_found", "Market not found");
  const reserves = initialReserves(market.liquidity);
  const nowTs = now();
  await run(
    db,
    "UPDATE markets SET status = 'open', opened_at = ?, updated_at = ? WHERE id = ?",
    [nowTs, nowTs, id]
  );
  // Seed outcome reserves.
  for (const label of ["YES", "NO"]) {
    const reserve = label === "YES" ? reserves.yes : reserves.no;
    await run(
      db,
      "INSERT INTO market_outcomes (id, market_id, label, reserve, volume, created_at) VALUES (?, ?, ?, ?, 0, ?) ON CONFLICT(market_id, label) DO NOTHING",
      [uuid(), id, label, Number(reserve), nowTs]
    );
  }
  // Seed latest-price row.
  await run(
    db,
    `INSERT INTO market_prices (market_id, price_yes, price_no, last_trade_at, updated_at) VALUES (?, 5000, 5000, ?, ?)
     ON CONFLICT(market_id) DO NOTHING`,
    [id, null, nowTs]
  );
  // Seed first history point.
  await run(
    db,
    `INSERT INTO market_price_history (market_id, price_yes, price_no, volume, bucket, timestamp) VALUES (?, 5000, 5000, 0, 'tick', ?)`,
    [id, nowTs]
  );
}

post("/markets/:id/submit", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "draft") throw new ApiError(409, "bad_status", `Market must be a draft (current: ${m.status})`);
  await run(ctx.env.DB, "UPDATE markets SET status = 'pending_approval', updated_at = ? WHERE id = ?", [now(), id]);
  await audit(ctx.env.DB, admin.user_id, "market_submitted", { targetType: "market", targetId: id, ip: ctx.ip });
  return ok({ status: "pending_approval" });
}, "admin");

post("/markets/:id/approve", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx, false);
  if (admin.role !== "super_admin") throw new ApiError(403, "forbidden", "Only super admins can approve markets");
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT m.*, c.is_restricted FROM markets m JOIN categories c ON c.slug = m.category_slug WHERE m.id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "pending_approval" && m.status !== "draft") throw new ApiError(409, "bad_status", `Market must be pending approval or draft (current: ${m.status})`);
  if (m.is_restricted) {
    // Blocked: restricted markets require compliance approval.
    throw new ApiError(409, "restricted_category", `Markets in restricted categories (${m.category_slug}) cannot be auto-published; set compliance approval first`);
  }
  await publishMarket(ctx.env.DB, id);
  await audit(ctx.env.DB, admin.user_id, "market_approved", { targetType: "market", targetId: id, ip: ctx.ip });
  return ok({ status: "open" });
}, "admin");

post("/markets/:id/reject", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx, false);
  if (admin.role !== "super_admin") throw new ApiError(403, "forbidden", "Only super admins can reject markets");
  const body = await readJson(ctx.request);
  const reason = cleanText(body.reason, 300);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "pending_approval" && m.status !== "draft") throw new ApiError(409, "bad_status", `Market must be pending approval or draft (current: ${m.status})`);
  await run(ctx.env.DB, "UPDATE markets SET status = 'cancelled', updated_at = ? WHERE id = ?", [now(), id]);
  await audit(ctx.env.DB, admin.user_id, "market_rejected", { targetType: "market", targetId: id, reason, ip: ctx.ip });
  return ok({ status: "cancelled" });
}, "admin");

post("/markets/:id/pause", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "open") throw new ApiError(409, "bad_status", "Market must be open");
  await run(ctx.env.DB, "UPDATE markets SET status = 'paused', updated_at = ? WHERE id = ?", [now(), id]);
  await audit(ctx.env.DB, admin.user_id, "market_paused", { targetType: "market", targetId: id, ip: ctx.ip });
  return ok({ status: "paused" });
}, "admin");

post("/markets/:id/resume", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "paused" && m.status !== "disputed") throw new ApiError(409, "bad_status", "Market must be paused or disputed");
  await run(ctx.env.DB, "UPDATE markets SET status = 'open', updated_at = ? WHERE id = ?", [now(), id]);
  await audit(ctx.env.DB, admin.user_id, "market_resumed", { targetType: "market", targetId: id, ip: ctx.ip });
  return ok({ status: "open" });
}, "admin");

post("/markets/:id/dispute", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "open") throw new ApiError(409, "bad_status", "Market must be open");
  await run(ctx.env.DB, "UPDATE markets SET status = 'disputed', updated_at = ? WHERE id = ?", [now(), id]);
  await audit(ctx.env.DB, admin.user_id, "market_disputed", { targetType: "market", targetId: id, ip: ctx.ip });
  return ok({ status: "disputed" });
}, "admin");

post("/markets/:id/close", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "open" && m.status !== "paused" && m.status !== "disputed") throw new ApiError(409, "bad_status", "Market must be open/paused/disputed");
  await run(ctx.env.DB, "UPDATE markets SET status = 'closed', closes_at = ?, updated_at = ? WHERE id = ?", [now(), now(), id]);
  // Open positions should resolve through the resolution flow, not close.
  await audit(ctx.env.DB, admin.user_id, "market_closed", { targetType: "market", targetId: id, ip: ctx.ip });
  return ok({ status: "closed" });
}, "admin");

post("/markets/:id/resolve", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const outcome = str(body.outcome || "", { required: true, field: "outcome" }).toUpperCase();
  if (outcome !== "YES" && outcome !== "NO") throw new ApiError(400, "bad_outcome", "outcome must be YES or NO");
  const explanation = cleanText(body.explanation, 1000);
  const evidenceUrl = cleanText(body.evidenceUrl, 500);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "closed" && m.status !== "open" && m.status !== "paused") throw new ApiError(409, "bad_status", `Only open/paused/closed markets can be resolved (current: ${m.status})`);
  const result = await resolveMarket(ctx.env.DB, id, outcome as "YES" | "NO", admin.user_id, { explanation, evidenceUrl });
  await audit(ctx.env.DB, admin.user_id, "market_resolved", {
    targetType: "market", targetId: id,
    newValue: { outcome, users_paid: result.users_paid, total_paid: result.total_paid },
    reason: explanation, ip: ctx.ip,
  });
  return ok(result);
}, "admin");

post("/markets/:id/cancel", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const reason = cleanText(body.reason, 300);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status === "resolved" || m.status === "cancelled") throw new ApiError(409, "bad_status", "Already resolved/cancelled");
  const result = await cancelMarket(ctx.env.DB, id, admin.user_id, reason);
  await audit(ctx.env.DB, admin.user_id, "market_cancelled", {
    targetType: "market", targetId: id,
    newValue: { refunded_users: result.users_paid, refunded_credits: result.total_paid },
    reason, ip: ctx.ip,
  });
  return ok(result);
}, "admin");

// ── Admin: delete market (draft/cancelled only) ──────────────────────────────
del("/markets/:id", async (ctx: Ctx) => {
  const admin = requireAdmin(ctx);
  const id = ctx.params.id;
  const m = await getRow(ctx.env.DB, "SELECT * FROM markets WHERE id = ?", [id]);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "draft" && m.status !== "cancelled") throw new ApiError(409, "bad_status", "Only draft or cancelled markets can be deleted");
  await run(ctx.env.DB, "DELETE FROM markets WHERE id = ?", [id]);
  await audit(ctx.env.DB, admin.user_id, "market_deleted", { targetType: "market", targetId: id, ip: ctx.ip });
  return ok({ deleted: true });
}, "admin");
