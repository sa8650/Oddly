/**
 * Oddly backend — trading routes.
 * Routes: POST /markets/:id/trades (immediate order), POST /orders (new order),
 *         DELETE /orders/:id (cancel), GET /orders/:id (get), GET /markets/:id/orders (public)
 */

import { Ctx, now, uuid, getRow, allRows, run, clampInt } from "../_lib/core.ts";
import { ApiError, ok, readJson, str, num } from "../_lib/http.ts";
import { requireUser, requireAdmin } from "../_lib/auth.ts";
import { placeOrder, cancelOrder, sweepLimitOrders } from "../_lib/market.ts";
import { get, post, del } from "../_lib/router.ts";

// ── Immediate order (market/limit) ───────────────────────────────────────────
post("/orders", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const body = await readJson(ctx.request);
  const order = await placeOrder(ctx.env.DB, ctx, body);
  const result = order.fill ? { filled: true, ...order.fill } : { filled: false, order: order.order };
  // Notify order owner on fill (in-app).
  if (order.fill) {
    await run(
      ctx.env.DB,
      `INSERT INTO notifications (id, user_id, type, title, body, link, created_at)
       VALUES (?, ?, 'order_executed', ?, ?, ?, ?)`,
      [
        uuid(), u.user_id,
        order.fill.action === "BUY" ? `Bought ${order.fill.side}` : `Sold ${order.fill.side}`,
        `${order.fill.shares.toFixed(2)} shares @ ${(order.fill.avgPriceBps / 100).toFixed(2)}% avg`,
        `/markets/${body.marketId}`,
        now(),
      ]
    ).catch(() => {});
    await sweepLimitOrders(ctx.env.DB, ctx, body.marketId).catch(() => {});
  }
  return ok(result);
}, "user");

// ── Get single order ─────────────────────────────────────────────────────────
get("/orders/:id", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const order = await getRow(ctx.env.DB, "SELECT * FROM orders WHERE id = ?", [ctx.params.id]);
  if (!order) throw new ApiError(404, "order_not_found", "Order not found");
  if (order.user_id !== u.user_id && ctx.user?.role !== "super_admin" && ctx.user?.role !== "admin") {
    throw new ApiError(403, "forbidden", "Not your order");
  }
  return ok(order);
}, "user");

// ── Cancel order ──────────────────────────────────────────────────────────────
del("/orders/:id", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  await cancelOrder(ctx.env.DB, ctx, ctx.params.id);
  return ok({ cancelled: true });
}, "user");

// ── Public market orders (resting / filled by self) ───────────────────────────
get("/markets/:id/orders", async (ctx: Ctx) => {
  const id = ctx.params.id;
  const rows = await allRows(
    ctx.env.DB,
    `SELECT o.id, o.side, o.action, o.type, o.status, o.quantity, o.filled_quantity, o.filled_credits, o.avg_fill_price, o.limit_price_bps, o.created_at, o.updated_at
       FROM orders o
      WHERE o.market_id = ?
      ORDER BY o.created_at DESC LIMIT 100`,
    [id]
  );
  return ok({
    items: rows.map((o) => ({
      ...o,
      quantity: Number(o.quantity) / 1_000_000,
      filledQuantity: Number(o.filled_quantity) / 1_000_000,
    })),
  });
}, "public");

// ── Admin: trades & price sweep helper ─────────────────────────────────────────
post("/markets/:id/sweep", async (ctx: Ctx) => {
  requireAdmin(ctx);
  const filled = await sweepLimitOrders(ctx.env.DB, ctx, ctx.params.id);
  return ok({ filled });
}, "admin");
