/**
 * Oddly backend — prediction market engine (CPMM) + order execution.
 *
 * Each trade is assembled into ONE atomic D1 batch covering: outcome reserves,
 * market volume/collateral, the trade row, the order fill, the user position,
 * the credit ledger (balance update guarded by CHECK balance >= 0), and the
 * price snapshot/history. If anything fails the whole batch rolls back.
 *
 * All share math uses the pure engine in ../../shared/market-engine.ts.
 */

import {
  Ctx,
  now,
  uuid,
  getRow,
  run,
  clampInt,
} from "./core.ts";
import { ApiError } from "./http.ts";
import { buildLedgerStatements, LedgerEntry } from "./ledger.ts";
import {
  SHARE_SCALE,
  BPS,
  Reserves,
  quoteBuy,
  quoteSell,
  sharesForCost,
  costToBuy,
  proceedsForSell,
  yesPriceBps,
  noPriceBps,
} from "../../shared/market-engine.ts";

const S = (n: number) => BigInt(Math.round(n)) * SHARE_SCALE;
const toReal = (scaled: bigint) => Number(scaled) / Number(SHARE_SCALE);
const big = (n: number | bigint) => BigInt(Math.round(Number(n)));

export type Side = "YES" | "NO";
export type Action = "BUY" | "SELL";
export type OrderType = "MARKET" | "LIMIT";

export interface MarketState {
  id: string;
  status: string;
  closes_at: number | null;
  min_order_credits: number;
  max_order_credits: number;
  fee_bps: number;
  liquidity: number;
  collateral: number;
  reserveYes: bigint;
  reserveNo: bigint;
  volume_total: number;
  volume_yes: number;
  volume_no: number;
  participants_count: number;
}

export interface PreparedTrade {
  statements: any[];
  result: {
    shares: number;
    credits: number;
    fee: number;
    avgPriceBps: number;
    newYesPrice: number;
    newNoPrice: number;
    action: Action;
    side: Side;
    filled: boolean;
  };
}

export async function loadMarketState(db: D1Database, marketId: string): Promise<MarketState | null> {
  const m = await getRow(
    db,
    `SELECT id, status, closes_at, min_order_credits, max_order_credits, fee_bps,
            liquidity, collateral, volume_total, volume_yes, volume_no, participants_count
       FROM markets WHERE id = ?`,
    [marketId]
  );
  if (!m) return null;
  const outcomes = await allRowsSafe(
    db,
    "SELECT label, reserve FROM market_outcomes WHERE market_id = ?",
    [marketId]
  );
  const fallbackScaled = big(m.liquidity) * SHARE_SCALE;
  const yes = outcomes.find((o) => o.label === "YES")?.reserve ?? fallbackScaled;
  const no = outcomes.find((o) => o.label === "NO")?.reserve ?? fallbackScaled;
  return {
    id: m.id,
    status: m.status,
    closes_at: m.closes_at,
    min_order_credits: m.min_order_credits,
    max_order_credits: m.max_order_credits,
    fee_bps: m.fee_bps,
    liquidity: m.liquidity,
    collateral: m.collateral,
    reserveYes: big(yes),
    reserveNo: big(no),
    volume_total: m.volume_total,
    volume_yes: m.volume_yes,
    volume_no: m.volume_no,
    participants_count: m.participants_count,
  };
}

async function allRowsSafe(db: D1Database, sql: string, params: unknown[]) {
  const r = await db.prepare(sql).bind(...(params as any[])).all();
  return (r.results as any[]) ?? [];
}

export function reservesOf(m: MarketState): Reserves {
  return { yes: m.reserveYes, no: m.reserveNo };
}

export function priceOf(m: MarketState): { yes: number; no: number } {
  const r = reservesOf(m);
  return { yes: yesPriceBps(r), no: noPriceBps(r) };
}

function computeFee(credits: number, feeBps: number): number {
  if (feeBps <= 0) return 0;
  return Math.max(1, Math.round((credits * feeBps) / 10000));
}

/**
 * Determine the trade size (scaled shares) for a BUY given the user's balance,
 * order caps, and optional limit price. Returns the sized shares (scaled).
 */
function sizeBuy(
  m: MarketState,
  amountType: "SHARES" | "CREDITS",
  amount: number,
  balance: number,
  limitBps: number | null
): bigint {
  const r = reservesOf(m);
  let b: bigint;
  if (amountType === "CREDITS") {
    b = sharesForCost(r.yes, r.no, big(Math.max(0, Math.floor(amount))));
  } else {
    b = S(amount);
  }
  // Cap by maximum order size (in credits).
  const maxShares = sharesForCost(r.yes, r.no, big(m.max_order_credits));
  if (b > maxShares) b = maxShares;

  // Enforce limit price: average fill price must be <= limitBps.
  if (limitBps !== null) {
    b = capSharesByAvgPrice("BUY", r, b, limitBps);
  }

  // Affordability: ensure cost + fee <= balance. Fast path first.
  if (b > 0n) {
    const cost = Number(costToBuy(r.yes, r.no, b));
    if (cost + computeFee(cost, m.fee_bps) <= balance) return b;
  }
  let lo = 0n;
  let hi = b;
  let best = 0n;
  for (let i = 0; i < 44; i++) {
    const mid = (lo + hi) / 2n;
    if (mid <= 0n) break;
    const cost = Number(costToBuy(r.yes, r.no, mid));
    const fee = computeFee(cost, m.fee_bps);
    if (cost + fee <= balance) {
      best = mid;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}

/**
 * Determine the trade size (scaled shares) for a SELL given holdings, order
 * caps, and optional limit price.
 */
function sizeSell(
  m: MarketState,
  amountType: "SHARES" | "CREDITS",
  amount: number,
  heldScaled: bigint,
  limitBps: number | null
): bigint {
  const r = reservesOf(m);
  let b: bigint;
  if (amountType === "CREDITS") {
    // Find shares whose proceeds >= amount.
    let lo = 0n;
    let hi = heldScaled;
    let best = 0n;
    for (let i = 0; i < 44; i++) {
      const mid = (lo + hi) / 2n;
      if (mid <= 0n) break;
      const proceeds = Number(proceedsForSell(r.yes, r.no, mid));
      if (proceeds >= Math.max(0, Math.floor(amount))) {
        best = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    b = best;
  } else {
    b = S(amount);
  }
  if (b > heldScaled) b = heldScaled;

  // Cap by max order (in credits) — shares whose proceeds stay within the cap.
  const maxByCredits = sharesForProceeds(r, m.max_order_credits, heldScaled);
  if (b > maxByCredits) b = maxByCredits;

  if (limitBps !== null) {
    b = capSharesByAvgPrice("SELL", r, b, limitBps);
  }
  if (b > heldScaled) b = heldScaled;
  return b;
}

/**
 * Scaled shares whose SELL proceeds would be NO MORE than `credits`,
 * bounded by `maxShares`. Used to size orders against the max-order cap.
 */
function sharesForProceeds(r: Reserves, credits: number, maxShares: bigint): bigint {
  let lo = 0n;
  let hi = maxShares; // upper bound — the user's actual holdings
  let best = 0n;
  const target = Math.max(0, Math.floor(credits));
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2n;
    if (mid <= 0n) break;
    if (Number(proceedsForSell(r.yes, r.no, mid)) <= target) {
      best = mid;
      lo = mid;
    } else hi = mid;
  }
  return best;
}

/** Reduce shares so the average fill price satisfies the limit. */
function capSharesByAvgPrice(action: Action, r: Reserves, maxB: bigint, limitBps: number): bigint {
  const limitPerShare = limitBps / 10000; // credits per share
  let lo = 0n;
  let hi = maxB;
  let best = 0n;
  for (let i = 0; i < 44; i++) {
    const mid = (lo + hi) / 2n;
    if (mid <= 0n) break;
    let avg: number;
    if (action === "BUY") {
      const cost = Number(costToBuy(r.yes, r.no, mid));
      avg = cost / toReal(mid);
      if (avg <= limitPerShare + 1e-9) {
        best = mid;
        lo = mid;
      } else hi = mid;
    } else {
      const proceeds = Number(proceedsForSell(r.yes, r.no, mid));
      avg = proceeds / toReal(mid);
      if (avg >= limitPerShare - 1e-9) {
        best = mid;
        lo = mid;
      } else hi = mid;
    }
  }
  return best;
}

export interface TradeParams {
  marketId: string;
  side: Side;
  action: Action;
  amountType: "SHARES" | "CREDITS";
  amount: number;
  limitBps?: number | null;
  orderId?: string | null;
  idempotencyKey?: string | null;
}

/**
 * Build (but do not execute) the atomic trade batch. Throws ApiError on any
 * validation failure. Caller runs db.batch(statements).
 */
export async function prepareTrade(db: D1Database, ctx: Ctx, p: TradeParams): Promise<PreparedTrade> {
  const user = ctx.user!;
  const me = await getRow(db, "SELECT trading_restricted FROM users WHERE user_id = ?", [user.user_id]);
  if (me?.trading_restricted) {
    throw new ApiError(403, "trading_restricted", "Trading is restricted for your account");
  }
  const m = await loadMarketState(db, p.marketId);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");
  if (m.status !== "open") throw new ApiError(409, "market_not_open", "This market is not open for trading");
  if (m.closes_at && m.closes_at < now())
    throw new ApiError(409, "market_closed", "This market has closed");

  const balance = await readBalanceSafe(db, user.user_id);
  const creditEntry: LedgerEntry = {
    user_id: user.user_id,
    type: p.action === "BUY" ? "market_purchase" : "market_sale",
    amount: 0,
    market_id: p.marketId,
    order_id: p.orderId ?? null,
    description: `${p.action === "BUY" ? "Bought" : "Sold"} ${p.side} shares`,
    idempotency_key: p.idempotencyKey ?? null,
    metadata: { side: p.side, action: p.action },
  };

  let b: bigint;
  if (p.action === "BUY") {
    b = sizeBuy(m, p.amountType, p.amount, balance, p.limitBps ?? null);
  } else {
    const pos = await getRow(
      db,
      "SELECT shares FROM positions WHERE user_id = ? AND market_id = ? AND side = ? AND status = 'open'",
      [user.user_id, p.marketId, p.side]
    );
    const held = pos ? big(pos.shares) : 0n;
    if (held <= 0n) throw new ApiError(400, "no_position", `You do not hold any ${p.side} shares to sell`);
    b = sizeSell(m, p.amountType, p.amount, held, p.limitBps ?? null);
  }

  if (b <= 0n) {
    throw new ApiError(400, "trade_too_small", "Order size is too small or exceeds your balance/holdings");
  }

  const r = reservesOf(m);
  const q =
    p.action === "BUY"
      ? quoteBuy(r, p.side, b)
      : quoteSell(r, p.side, b);

  const cost = Number(q.credits);
  const fee = computeFee(cost, m.fee_bps);

  if (p.action === "BUY") {
    if (cost + fee > balance) throw new ApiError(400, "insufficient_funds", "Insufficient credits");
    if (cost < m.min_order_credits)
      throw new ApiError(400, "below_min_order", `Minimum order is ${m.min_order_credits} credits`);
    creditEntry.amount = -(cost + fee);
  } else {
    if (cost - fee <= 0) throw new ApiError(400, "trade_too_small", "Proceeds too small after fees");
    creditEntry.amount = cost - fee;
  }

  // Build statements.
  const statements: any[] = [];
  const newR = q.reserves;
  statements.push(
    db
      .prepare("UPDATE market_outcomes SET reserve = ? WHERE market_id = ? AND label = 'YES'")
      .bind(Number(newR.yes), p.marketId)
  );
  statements.push(
    db
      .prepare("UPDATE market_outcomes SET reserve = ? WHERE market_id = ? AND label = 'NO'")
      .bind(Number(newR.no), p.marketId)
  );

  const volField = p.side === "YES" ? "volume_yes" : "volume_no";
  statements.push(
    db
      .prepare(
        `UPDATE markets
            SET collateral = collateral + ?,
                volume_total = volume_total + ?,
                ${volField} = ${volField} + ?,
                participants_count = participants_count + CASE
                  WHEN (SELECT COUNT(*) FROM positions WHERE user_id = ? AND market_id = ? AND status='open') = 0 THEN 1 ELSE 0 END,
                updated_at = ?
          WHERE id = ?`
      )
      .bind(
        p.action === "BUY" ? cost : -cost,
        cost,
        cost,
        user.user_id,
        p.marketId,
        now(),
        p.marketId
      )
  );

  const tradeId = uuid();
  statements.push(
    db
      .prepare(
        `INSERT INTO trades (id, market_id, order_id, user_id, side, action, shares, price_bps, credits, fee, txn_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        tradeId,
        p.marketId,
        p.orderId ?? null,
        user.user_id,
        p.side,
        p.action,
        Number(b),
        q.avgPriceBps,
        cost,
        fee,
        null,
        now()
      )
  );

  if (p.orderId) {
    const newFilled = p.amountType === "SHARES" ? Number(b) : null;
    statements.push(
      db
        .prepare(
          `UPDATE orders
              SET filled_quantity = filled_quantity + ?,
                  filled_credits = filled_credits + ?,
                  avg_fill_price = CASE WHEN filled_quantity + ? > 0 THEN (avg_fill_price * filled_quantity + ? * ?) / (filled_quantity + ?) ELSE ? END,
                  status = CASE WHEN filled_quantity + ? >= quantity THEN 'filled' ELSE 'partial' END,
                  updated_at = ?
            WHERE id = ?`
        )
        .bind(
          Number(b),
          cost,
          Number(b),
          q.avgPriceBps,
          Number(b),
          Number(b),
          q.avgPriceBps,
          Number(b),
          now(),
          p.orderId
        )
    );
  }

  // Position upsert (compute weighted average in JS).
  const pos = await getRow(
    db,
    "SELECT shares, avg_price_bps, realized_credits FROM positions WHERE user_id = ? AND market_id = ? AND side = ?",
    [user.user_id, p.marketId, p.side]
  );
  const oldShares = pos ? big(pos.shares) : 0n;
  const oldAvg = pos ? Number(pos.avg_price_bps) : 0;
  const oldRealized = pos ? Number(pos.realized_credits) : 0;
  let newShares: bigint;
  let newAvg: number;
  if (p.action === "BUY") {
    newShares = oldShares + b;
    newAvg =
      Number(newShares) > 0
        ? (oldAvg * Number(oldShares) + q.avgPriceBps * Number(b)) / Number(newShares)
        : q.avgPriceBps;
  } else {
    newShares = oldShares - b;
    newAvg = oldAvg; // cost basis unchanged on partial sell
  }
  const newRealized = oldRealized + (p.action === "SELL" ? cost - fee : 0);
  if (pos) {
    statements.push(
      db
        .prepare(
          `UPDATE positions
              SET shares = ?, avg_price_bps = ?, realized_credits = ?, updated_at = ?, status = 'open'
            WHERE user_id = ? AND market_id = ? AND side = ?`
        )
        .bind(Number(newShares), Math.round(newAvg), newRealized, now(), user.user_id, p.marketId, p.side)
    );
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO positions (id, user_id, market_id, side, shares, avg_price_bps, realized_credits, opened_at, updated_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`
        )
        .bind(
          uuid(),
          user.user_id,
          p.marketId,
          p.side,
          Number(b),
          q.avgPriceBps,
          0,
          now(),
          now()
        )
    );
  }

  // Ledger (balance update + ledger row), guarded against negative balance.
  statements.push(...buildLedgerStatements(db, [creditEntry]));

  // Price snapshot + (throttled) history.
  statements.push(...priceStatements(db, p.marketId, newR));

  const newPrice = priceOf({ ...m, reserveYes: newR.yes, reserveNo: newR.no });
  return {
    statements,
    result: {
      shares: toReal(b),
      credits: cost,
      fee,
      avgPriceBps: q.avgPriceBps,
      newYesPrice: newPrice.yes,
      newNoPrice: newPrice.no,
      action: p.action,
      side: p.side,
      filled: true,
    },
  };
}

export function priceStatements(db: D1Database, marketId: string, r: Reserves): any[] {
  const yes = yesPriceBps(r);
  const no = noPriceBps(r);
  const stmts: any[] = [
    db
      .prepare(
        `INSERT INTO market_prices (market_id, price_yes, price_no, last_trade_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(market_id) DO UPDATE SET price_yes=excluded.price_yes, price_no=excluded.price_no, last_trade_at=excluded.last_trade_at, updated_at=excluded.updated_at`
      )
      .bind(marketId, yes, no, now(), now()),
  ];
  // Throttle history inserts to at most one per 60s or on >1bps move.
  stmts.push(
    db
      .prepare(
        `INSERT INTO market_price_history (market_id, price_yes, price_no, volume, bucket, timestamp)
         SELECT ?, ?, ?, 0, 'tick', ?
         WHERE NOT EXISTS (
           SELECT 1 FROM market_price_history
           WHERE market_id = ? AND timestamp > ? AND ABS(price_yes - ?) < 2
         )`
      )
      .bind(marketId, yes, no, now(), marketId, now() - 60, yes)
  );
  return stmts;
}

async function readBalanceSafe(db: D1Database, user_id: string): Promise<number> {
  const row = await db.prepare("SELECT balance FROM user_balances WHERE user_id = ?").bind(user_id).first();
  return row ? (row as any).balance : 0;
}

/**
 * Create an order row and (for market orders, or immediately-fillable limit
 * orders) execute it. Returns the order and any fill result.
 */
export async function placeOrder(db: D1Database, ctx: Ctx, body: any): Promise<{ order: any; fill?: any }> {
  const user = ctx.user!;
  const marketId = String(body.marketId || "");
  const side = String(body.side || "").toUpperCase();
  const action = String(body.action || "").toUpperCase();
  const type = String(body.type || "MARKET").toUpperCase();
  const amountType = body.amountType === "CREDITS" ? "CREDITS" : "SHARES";
  const amount = Number(body.amount);
  const limitBps = body.limitPrice != null ? clampInt(Math.round(Number(body.limitPrice) * 100), 0, 10000) : null;
  const idem = body.idempotencyKey ? String(body.idempotencyKey) : null;

  if (side !== "YES" && side !== "NO") throw new ApiError(400, "bad_side", "side must be YES or NO");
  if (action !== "BUY" && action !== "SELL") throw new ApiError(400, "bad_action", "action must be BUY or SELL");
  if (type !== "MARKET" && type !== "LIMIT") throw new ApiError(400, "bad_type", "type must be MARKET or LIMIT");
  if (!Number.isFinite(amount) || amount <= 0) throw new ApiError(400, "bad_amount", "amount must be positive");

  const meRestricted = await getRow(db, "SELECT trading_restricted FROM users WHERE user_id = ?", [user.user_id]);
  if (meRestricted?.trading_restricted) {
    throw new ApiError(403, "trading_restricted", "Trading is restricted for your account");
  }

  const m = await loadMarketState(db, marketId);
  if (!m) throw new ApiError(404, "market_not_found", "Market not found");

  // Determine target quantity (scaled) for the order row.
  const r = reservesOf(m);
  let quantityScaled: bigint;
  if (amountType === "CREDITS") {
    quantityScaled =
      action === "BUY"
        ? sharesForCost(r.yes, r.no, big(Math.floor(amount)))
        : sharesForProceeds(r, Math.floor(amount), r.yes + r.no);
  } else {
    quantityScaled = S(amount);
  }
  if (quantityScaled <= 0n) throw new ApiError(400, "bad_amount", "Order amount too small");

  const orderId = uuid();
  const expiresAt = body.expiresInSeconds ? now() + clampInt(Number(body.expiresInSeconds), 60, 60 * 60 * 24 * 30) : null;

  // Idempotent create: if the client retries with the same key, return the existing order.
  if (idem) {
    const existing = await getRow(db, "SELECT * FROM orders WHERE idempotency_key = ?", [idem]);
    if (existing) return { order: existing };
  }

  // Decide whether to fill immediately.
  const fillNow =
    type === "MARKET" ||
    (type === "LIMIT" && limitBps !== null && priceConditionMet(m, side, action, limitBps));

  const orderInsert = db
    .prepare(
      `INSERT INTO orders (id, user_id, market_id, side, action, type, status, quantity, filled_quantity, filled_credits, limit_price_bps, expires_at, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, 0, 0, ?, ?, ?, ?, ?)`
    )
    .bind(
      orderId,
      user.user_id,
      marketId,
      side,
      action,
      type,
      Number(quantityScaled),
      limitBps,
      expiresAt,
      idem,
      now(),
      now(),
    );

  if (!fillNow) {
    await run(db, `INSERT INTO orders (id, user_id, market_id, side, action, type, status, quantity, filled_quantity, filled_credits, limit_price_bps, expires_at, idempotency_key, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'open', ?, 0, 0, ?, ?, ?, ?, ?)`, [
      orderId, user.user_id, marketId, side, action, type, Number(quantityScaled),
      limitBps, expiresAt, idem, now(), now(),
    ]);
    const order = await getRow(db, "SELECT * FROM orders WHERE id = ?", [orderId]);
    return { order };
  }

  // Execute immediately. The order INSERT is part of the same atomic batch so a
  // failed fill cannot leave an orphaned open order behind.
  const prepared = await prepareTrade(db, ctx, {
    marketId,
    side: side as Side,
    action: action as Action,
    amountType,
    amount,
    limitBps,
    orderId,
    idempotencyKey: idem,
  });
  prepared.statements.unshift(orderInsert);
  await db.batch(prepared.statements);
  const order = await getRow(db, "SELECT * FROM orders WHERE id = ?", [orderId]);
  return { order, fill: prepared.result };
}

function priceConditionMet(m: MarketState, side: Side, action: Action, limitBps: number): boolean {
  const p = priceOf(m);
  const cur = side === "YES" ? p.yes : p.no;
  // BUY fills when current price <= limit; SELL fills when current price >= limit.
  return action === "BUY" ? cur <= limitBps : cur >= limitBps;
}

/**
 * Cancel a resting order (only by its owner, only if not fully filled).
 */
export async function cancelOrder(db: D1Database, ctx: Ctx, orderId: string): Promise<void> {
  const user = ctx.user!;
  const order = await getRow(db, "SELECT * FROM orders WHERE id = ?", [orderId]);
  if (!order) throw new ApiError(404, "order_not_found", "Order not found");
  if (order.user_id !== user.user_id) throw new ApiError(403, "forbidden", "Not your order");
  if (order.status === "filled" || order.status === "cancelled" || order.status === "expired")
    throw new ApiError(409, "order_final", "Order can no longer be cancelled");
  await run(
    db,
    "UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?",
    [now(), orderId]
  );
}

/**
 * Sweep resting LIMIT orders on a market whose price condition is now met.
 * Called after every trade and via a manual trigger.
 */
export async function sweepLimitOrders(db: D1Database, ctx: Ctx, marketId: string): Promise<number> {
  const open = await allRowsSafe(
    db,
    "SELECT * FROM orders WHERE market_id = ? AND type = 'LIMIT' AND status IN ('open','partial') AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at ASC",
    [marketId, now()]
  );
  let filled = 0;
  for (const o of open) {
    const m = await loadMarketState(db, marketId);
    if (!m || m.status !== "open") break;
    if (!priceConditionMet(m, o.side, o.action, o.limit_price_bps)) continue;
    // Skip orders that belong to the acting admin sweep context (any user); we
    // execute on behalf of the order owner. Build a per-owner ctx.
    const ownerCtx: Ctx = { ...ctx, user: { ...ctx.user!, user_id: o.user_id } as any };
    const remainingShares = o.quantity - o.filled_quantity;
    if (remainingShares <= 0) continue;
    const amountType = "SHARES";
    try {
      const prepared = await prepareTrade(db, ownerCtx, {
        marketId,
        side: o.side,
        action: o.action,
        amountType,
        amount: toReal(big(remainingShares)),
        limitBps: o.limit_price_bps,
        orderId: o.id,
      });
      await db.batch(prepared.statements);
      filled++;
    } catch {
      // Owner may lack balance / holdings; leave resting.
    }
  }
  return filled;
}
