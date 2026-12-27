/**
 * Oddly backend — portfolio routes.
 * Routes: GET /portfolio/overview, /portfolio/positions, /portfolio/orders, /portfolio/transactions
 */

import { Ctx, getRow, allRows, clampInt, paginate, pageEnvelope } from "../_lib/core.ts";
import { ApiError, ok, readJson } from "../_lib/http.ts";
import { requireUser } from "../_lib/auth.ts";
import { get } from "../_lib/router.ts";

// ── Overview ─────────────────────────────────────────────────────────────────
get("/portfolio/overview", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const balance = await getRow(ctx.env.DB, "SELECT balance, total_earned, total_spent, lifetime_volume FROM user_balances WHERE user_id = ?", [u.user_id]);

  const positions = await allRows(
    ctx.env.DB,
    `SELECT p.*, m.question, m.status AS market_status, p2.price_yes, p2.price_no
       FROM positions p
       JOIN markets m ON m.id = p.market_id
       LEFT JOIN market_prices p2 ON p2.market_id = m.id
      WHERE p.user_id = ?`,
    [u.user_id]
  );
  let value = 0;
  let costBasis = 0;
  let realized = 0;
  let openCount = 0;
  let resolvedValue = 0;
  for (const p of positions) {
    const shares = Number(p.shares) / 1_000_000;
    const priceBps = p.side === "YES" ? (p.price_yes ?? 5000) : (p.price_no ?? 5000);
    const posValue = Math.round((shares * priceBps) / 10000);
    if (p.status === "open") { value += posValue; openCount++; }
    else if (p.status === "resolved") { resolvedValue += posValue; }
    realized += p.realized_credits || 0;
    costBasis += Math.round((shares * (p.avg_price_bps || 0)) / 10000);
  }
  const openOrders = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n, COALESCE(SUM(quantity - filled_quantity), 0) AS remaining FROM orders WHERE user_id = ? AND status IN ('open','partial')", [u.user_id]);
  const totalInvested = positions.filter((p) => p.status === "open").reduce((s, p) => s + Math.round((Number(p.shares) / 1_000_000 * (p.avg_price_bps || 0)) / 10000), 0);

  return ok({
    available: balance?.balance ?? 0,
    lifetimeVolume: balance?.lifetime_volume ?? 0,
    totalEarned: balance?.total_earned ?? 0,
    totalSpent: balance?.total_spent ?? 0,
    portfolioValue: value,
    positionsValue: value,
    resolvedValue,
    openPositions: openCount,
    openOrders: openOrders?.n ?? 0,
    openOrderRemaining: Number(openOrders?.remaining ?? 0) / 1_000_000,
    totalInvested,
    realizedPnl: realized,
    unrealizedPnl: value - totalInvested,
  });
}, "user");

// ── Positions list ───────────────────────────────────────────────────────────
get("/portfolio/positions", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const status = (ctx.url.searchParams.get("status") || "").toLowerCase();
  const conditions = ["p.user_id = ?"];
  const params: any[] = [u.user_id];
  if (status) { conditions.push("p.status = ?"); params.push(status); }
  const rows = await allRows(
    ctx.env.DB,
    `SELECT p.*, m.question, m.status AS market_status, m.outcome AS market_outcome, p2.price_yes, p2.price_no
       FROM positions p
       JOIN markets m ON m.id = p.market_id
       LEFT JOIN market_prices p2 ON p2.market_id = m.id
      WHERE ${conditions.join(" AND ")}
      ORDER BY p.updated_at DESC`,
    params
  );
  const items = rows.map((p) => {
    const shares = Number(p.shares) / 1_000_000;
    const priceBps = p.side === "YES" ? (p.price_yes ?? 5000) : (p.price_no ?? 5000);
    const value = Math.round((shares * priceBps) / 10000);
    const cost = Math.round((shares * (p.avg_price_bps || 0)) / 10000);
    return {
      id: p.id,
      marketId: p.market_id,
      question: p.question,
      marketStatus: p.market_status,
      marketOutcome: p.market_outcome,
      side: p.side,
      shares,
      avgPriceBps: p.avg_price_bps,
      realizedCredits: p.realized_credits,
      status: p.status,
      currentPriceBps: priceBps,
      value,
      costBasis: cost,
      unrealizedPnl: value - cost,
      openedAt: p.opened_at,
      updatedAt: p.updated_at,
    };
  });
  return ok({ items });
}, "user");

// ── Orders list ──────────────────────────────────────────────────────────────
get("/portfolio/orders", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const status = (ctx.url.searchParams.get("status") || "").toLowerCase();
  const page = clampInt(parseInt(ctx.url.searchParams.get("page") || "1", 10), 1, 10000);
  const pageSize = clampInt(parseInt(ctx.url.searchParams.get("pageSize") || "20", 10), 1, 50);
  const { page: p, pageSize: ps, offset } = paginate({ page, pageSize, max: 50 });
  const conditions = ["user_id = ?"];
  const params: any[] = [u.user_id];
  if (status) { conditions.push("status = ?"); params.push(status); }
  const total = await getRow(ctx.env.DB, `SELECT COUNT(*) AS n FROM orders WHERE ${conditions.join(" AND ")}`, params);
  const rows = await allRows(
    ctx.env.DB,
    `SELECT o.*, m.question AS market_question
       FROM orders o
       JOIN markets m ON m.id = o.market_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY o.created_at DESC
      LIMIT ? OFFSET ?`,
    [...params, ps, offset]
  );
  const items = rows.map((o) => ({
    id: o.id,
    marketId: o.market_id,
    marketQuestion: o.market_question,
    side: o.side,
    action: o.action,
    type: o.type,
    status: o.status,
    quantity: Number(o.quantity) / 1_000_000,
    filledQuantity: Number(o.filled_quantity) / 1_000_000,
    filledCredits: o.filled_credits,
    avgFillPriceBps: o.avg_fill_price,
    limitPriceBps: o.limit_price_bps,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
  }));
  return ok(pageEnvelope(items, p, ps, total?.n || 0));
}, "user");

// ── Transactions (ledger) ────────────────────────────────────────────────────
get("/portfolio/transactions", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const page = clampInt(parseInt(ctx.url.searchParams.get("page") || "1", 10), 1, 10000);
  const pageSize = clampInt(parseInt(ctx.url.searchParams.get("pageSize") || "20", 10), 1, 50);
  const { page: p, pageSize: ps, offset } = paginate({ page, pageSize, max: 50 });
  const total = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM credit_ledger WHERE user_id = ?", [u.user_id]);
  const rows = await allRows(
    ctx.env.DB,
    `SELECT * FROM credit_ledger WHERE user_id = ?
      ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [u.user_id, ps, offset]
  );
  return ok(pageEnvelope(rows, p, ps, total?.n || 0));
}, "user");

// ── Transfers ───────────────────────────────────────────────────────────────
export async function listTransfers(ctx: Ctx, param: string | null) {
  const conditions = param ? ["(from_user_id = ? OR to_user_id = ?)"] : ["1=1"];
  const params: any[] = [ctx.user!.user_id, ctx.user!.user_id];
  const total = await getRow(ctx.env.DB, `SELECT COUNT(*) AS n FROM credit_transfers WHERE ${conditions.join(" AND ")}`, params);
  const rows = await allRows(
    ctx.env.DB,
    `SELECT t.* FROM credit_transfers t
      WHERE ${conditions.join(" AND ")}
      ORDER BY t.created_at DESC LIMIT 50`,
    params
  );
  return { items: rows, total: total?.n || 0 };
}

get("/portfolio/transfers", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const list = await listTransfers(ctx, "both");
  return ok(list);
}, "user");
