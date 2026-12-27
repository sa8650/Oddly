import type { Env } from "./env";
import type { SessionUser } from "./db";
import { getSettings, n, ledgerMove, notifyStmt, versionGuard, rateLimit } from "./db";
import { HttpError, now, uid, asInt, asEnum, json } from "./lib";
import {
  bookSideFor,
  yesPriceFor,
  yesToOutcomePrice,
  pairTypeFor,
  matchYesBook,
  BookSide,
  RestingOrder,
  TakerIntent,
  PairType,
} from "./engine/matching";
import { feeOf, feeReserve, UNIT, Outcome, Side } from "./engine/types";

export const SYSTEM_USER = "system";
export const ESCROW_USER = "escrow";
const MAX_FILLS_PER_ORDER = 25;
const MAX_BOOK_ROWS = 60;

export interface MarketRow {
  id: string;
  slug: string;
  question: string;
  status: string;
  closes_at: number;
  book_version: number;
  next_seq: number;
  volume_units: number;
  trade_count: number;
  last_yes_price: number | null;
  requires_compliance: number;
}

export interface OrderRow {
  id: string;
  user_id: string;
  market_id: string;
  outcome: Outcome;
  side: Side;
  kind: "LIMIT" | "MARKET";
  price: number;
  yes_price: number;
  book_side: BookSide;
  shares: number;
  filled_shares: number;
  reserved_units: number;
  reserved_shares: number;
  status: string;
  seq: number;
  expires_at: number | null;
  cancel_reason: string | null;
  idempotency_key: string;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
}

interface Pos {
  userId: string;
  marketId: string;
  outcome: Outcome;
  shares: number;
  reserved: number;
  cost: number;
  realized: number;
  exists: boolean;
}

export function publicOrder(o: OrderRow) {
  return {
    id: o.id,
    marketId: o.market_id,
    outcome: o.outcome,
    side: o.side,
    kind: o.kind,
    price: o.price,
    shares: o.shares,
    filledShares: o.filled_shares,
    remainingShares: o.shares - o.filled_shares,
    reservedUnits: o.reserved_units,
    status: o.status,
    cancelReason: o.cancel_reason,
    expiresAt: o.expires_at,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    closedAt: o.closed_at,
  };
}

const posKey = (userId: string, outcome: Outcome) => `${userId}|${outcome}`;

async function loadPositions(db: D1Database, marketId: string, userIds: string[]): Promise<Map<string, Pos>> {
  const map = new Map<string, Pos>();
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return map;
  const placeholders = unique.map(() => "?").join(",");
  const rows = await db
    .prepare(`SELECT user_id, outcome, shares, reserved_shares, cost_units, realized_units FROM positions WHERE market_id = ? AND user_id IN (${placeholders})`)
    .bind(marketId, ...unique)
    .all<{ user_id: string; outcome: Outcome; shares: number; reserved_shares: number; cost_units: number; realized_units: number }>();
  for (const r of rows.results ?? []) {
    map.set(posKey(r.user_id, r.outcome), {
      userId: r.user_id,
      marketId,
      outcome: r.outcome,
      shares: r.shares,
      reserved: r.reserved_shares,
      cost: r.cost_units,
      realized: r.realized_units,
      exists: true,
    });
  }
  return map;
}

function getPos(map: Map<string, Pos>, userId: string, marketId: string, outcome: Outcome): Pos {
  const k = posKey(userId, outcome);
  let p = map.get(k);
  if (!p) {
    p = { userId, marketId, outcome, shares: 0, reserved: 0, cost: 0, realized: 0, exists: false };
    map.set(k, p);
  }
  return p;
}

function upsertPositionStmt(db: D1Database, p: Pos, at: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO positions (user_id, market_id, outcome, shares, reserved_shares, cost_units, realized_units, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, market_id, outcome) DO UPDATE SET
         shares = excluded.shares, reserved_shares = excluded.reserved_shares, cost_units = excluded.cost_units,
         realized_units = excluded.realized_units, updated_at = excluded.updated_at`
    )
    .bind(p.userId, p.marketId, p.outcome, p.shares, p.reserved, p.cost, p.realized, at, at);
}

/** Applies a buy fill to a position: shares increase, cost basis grows by the cash paid. */
function applyBuy(p: Pos, fill: number, notional: number) {
  p.shares += fill;
  p.cost += notional;
}

/** Applies a sell fill: cost basis is released pro-rata, realized P/L records the difference. */
function applySell(p: Pos, fill: number, netProceeds: number) {
  const costRelease = p.shares > 0 ? Math.floor((p.cost * fill) / p.shares) : 0;
  p.cost -= costRelease;
  p.shares -= fill;
  p.reserved -= fill;
  p.realized += netProceeds - costRelease;
}

interface PlaceInput {
  marketId: string;
  outcome: Outcome;
  side: Side;
  kind: "LIMIT" | "MARKET";
  price: number;
  shares: number;
  idempotencyKey: string;
  expiresInMinutes: number | null;
}

function parsePlace(body: Record<string, unknown>, marketId: string, settings: Record<string, string | number | boolean>): PlaceInput {
  const outcome = asEnum(body.outcome, "Outcome", ["YES", "NO"] as const);
  const side = asEnum(body.side, "Side", ["BUY", "SELL"] as const);
  const kind = asEnum(body.kind ?? "LIMIT", "Order type", ["LIMIT", "MARKET"] as const);
  const price = asInt(body.price, "Price", 1, 99);
  const shares = asInt(body.shares, "Shares", n(settings, "min_order_shares"), n(settings, "max_order_shares"));
  const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  if (idempotencyKey.length < 8 || idempotencyKey.length > 100) {
    throw new HttpError(400, "A unique idempotency key is required for every order.", "IDEMPOTENCY_REQUIRED");
  }
  let expiresInMinutes: number | null = null;
  if (body.expiresInMinutes !== undefined && body.expiresInMinutes !== null) {
    expiresInMinutes = asInt(body.expiresInMinutes, "Expiry", 1, 60 * 24 * 90);
  }
  return { marketId, outcome, side, kind, price, shares, idempotencyKey, expiresInMinutes };
}

export async function placeOrder(env: Env, user: SessionUser, marketId: string, body: Record<string, unknown>): Promise<Response> {
  const db = env.DB;
  const settings = await getSettings(db);
  const input = parsePlace(body, marketId, settings);

  const replay = await db.prepare("SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?").bind(user.id, input.idempotencyKey).first<OrderRow>();
  if (replay) return json({ order: publicOrder(replay), fills: [], replay: true });

  if (user.trading_restricted) throw new HttpError(403, "Trading is restricted on this account.", "TRADING_RESTRICTED");
  await rateLimit(db, `order:${user.id}`, 120, 60);

  const market = await db.prepare("SELECT id, slug, question, status, closes_at, book_version, next_seq, volume_units, trade_count, last_yes_price, requires_compliance FROM markets WHERE id = ?").bind(marketId).first<MarketRow>();
  if (!market) throw new HttpError(404, "Market not found.", "NOT_FOUND");
  const at = now();
  if (market.status !== "OPEN") throw new HttpError(409, "This market is not open for trading.", "MARKET_NOT_OPEN");
  if (market.closes_at <= at) throw new HttpError(409, "Trading for this market has closed.", "MARKET_CLOSED");

  const feeBps = n(settings, "fee_bps");
  const yesPrice = yesPriceFor(input.outcome, input.price);
  const bookSide = bookSideFor(input.side, input.outcome);
  const notional = input.price * input.shares;
  if (input.side === "BUY" && notional > n(settings, "max_order_credits") * UNIT) {
    throw new HttpError(400, "This order exceeds the maximum order size.", "VALIDATION");
  }

  const bal = await db.prepare("SELECT available_units FROM balances WHERE user_id = ?").bind(user.id).first<{ available_units: number }>();
  if (!bal) throw new HttpError(500, "Wallet not initialized.", "WALLET_MISSING");
  const ownPos = await db.prepare("SELECT shares, reserved_shares FROM positions WHERE user_id = ? AND market_id = ? AND outcome = ?").bind(user.id, marketId, input.outcome).first<{ shares: number; reserved_shares: number }>();

  let reserveUnits = 0;
  if (input.side === "BUY") {
    reserveUnits = notional + feeReserve(notional, feeBps);
    if (bal.available_units < reserveUnits) {
      throw new HttpError(409, "Insufficient available credits for this order.", "INSUFFICIENT_BALANCE");
    }
  } else {
    const free = (ownPos?.shares ?? 0) - (ownPos?.reserved_shares ?? 0);
    if (free < input.shares) throw new HttpError(409, "You do not hold enough free shares to sell.", "INSUFFICIENT_SHARES");
  }

  const oppositeBook: BookSide = bookSide === "BID" ? "ASK" : "BID";
  const cmp = bookSide === "BID" ? "<=" : ">=";
  const dir = bookSide === "BID" ? "ASC" : "DESC";
  const makerRows = await db
    .prepare(
      `SELECT * FROM orders WHERE market_id = ? AND book_side = ? AND status IN ('OPEN', 'PARTIAL') AND yes_price ${cmp} ?
       ORDER BY yes_price ${dir}, seq ASC LIMIT ?`
    )
    .bind(marketId, oppositeBook, yesPrice, MAX_BOOK_ROWS)
    .all<OrderRow>();
  const expiredRows = await db
    .prepare("SELECT * FROM orders WHERE market_id = ? AND status IN ('OPEN', 'PARTIAL') AND expires_at IS NOT NULL AND expires_at <= ? LIMIT 50")
    .bind(marketId, at)
    .all<OrderRow>();

  const crossingRows = (makerRows.results ?? []).filter((r) => !r.expires_at || r.expires_at > at);
  const restingBook: RestingOrder[] = crossingRows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    outcome: r.outcome,
    side: r.side,
    bookSide: r.book_side,
    yesPrice: r.yes_price,
    remaining: r.shares - r.filled_shares,
    seq: r.seq,
  }));
  const taker: TakerIntent = { outcome: input.outcome, side: input.side, bookSide, yesPrice, shares: input.shares };

  const { fills: planned, remaining: plannedRemaining } = matchYesBook(taker, restingBook);
  if (planned.some((f) => f.maker.userId === user.id)) {
    throw new HttpError(409, "This order would match your own resting order. Cancel it first.", "SELF_CROSS");
  }
  if (planned.length > MAX_FILLS_PER_ORDER || (crossingRows.length === MAX_BOOK_ROWS && plannedRemaining > 0)) {
    throw new HttpError(409, "This order would cross too many resting orders at once. Split it into smaller orders.", "ORDER_TOO_LARGE");
  }

  const involved = [user.id, ...planned.map((f) => f.maker.userId), ...expiredRows.results!.map((e) => e.user_id), SYSTEM_USER, ESCROW_USER];
  const pos = await loadPositions(db, marketId, involved);
  const at2 = now();
  const version = market.book_version;
  const takerId = uid();
  const takerSeq = market.next_seq;

  const batch: D1PreparedStatement[] = [...versionGuard(db, marketId, version, at2)];

  if (input.side === "SELL") {
    getPos(pos, user.id, marketId, input.outcome).reserved += input.shares;
  }

  let takerRes = input.side === "BUY" ? reserveUnits : 0;
  let takerFilled = 0;
  let volumeAdded = 0;
  let tradeCount = 0;
  let lastPrice: number | null = null;

  for (const e of expiredRows.results ?? []) {
    if (e.expires_at === null || e.expires_at > at2) continue;
    batch.push(...releaseOrder(db, e, pos, version, "Order expired", "EXPIRED", at2));
    batch.push(notifyStmt(db, e.user_id, "ORDER_CANCELLED", "Order expired", "A resting order reached its expiry and its reserve was released.", `/markets/${market.slug}`, at2));
  }

  batch.push(
    db
      .prepare(
        `INSERT INTO orders (id, user_id, market_id, outcome, side, kind, price, yes_price, book_side, shares, filled_shares,
          reserved_units, reserved_shares, status, seq, expires_at, cancel_reason, idempotency_key, created_at, updated_at, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'OPEN', ?, ?, NULL, ?, ?, ?, NULL)`
      )
      .bind(
        takerId,
        user.id,
        marketId,
        input.outcome,
        input.side,
        input.kind,
        input.price,
        yesPrice,
        bookSide,
        input.shares,
        takerSeq,
        input.expiresInMinutes ? at2 + input.expiresInMinutes * 60000 : null,
        input.idempotencyKey,
        at2,
        at2
      )
  );
  if (input.side === "BUY") {
    batch.push(...ledgerMove(db, { userId: user.id, dAvail: -reserveUnits, dRes: reserveUnits, type: "ORDER_RESERVE", idem: `reserve:${takerId}`, marketId, orderId: takerId }, at2));
  }

  const fillRecords: { shares: number; price: number; pairType: PairType; tradeId: string }[] = [];
  const touchedMakers = new Map<string, { row: OrderRow; filled: number; resUnits: number; resShares: number }>();

  for (const f of planned) {
    const makerRow = crossingRows.find((r) => r.id === f.maker.id)!;
    const mState = touchedMakers.get(makerRow.id) ?? { row: makerRow, filled: makerRow.filled_shares, resUnits: makerRow.reserved_units, resShares: makerRow.reserved_shares };
    const fill = f.shares;
    const tradeId = uid();
    const pT = yesToOutcomePrice(input.outcome, f.yesPrice);
    const pM = yesToOutcomePrice(makerRow.outcome, f.yesPrice);
    const nT = pT * fill;
    const nM = pM * fill;
    const fT = feeOf(nT, feeBps);
    const fM = feeOf(nM, feeBps);
    const pair = f.pairType;

    // Taker side
    takerFilled += fill;
    const tPos = getPos(pos, user.id, marketId, input.outcome);
    if (input.side === "BUY") {
      takerRes -= nT + fT;
      applyBuy(tPos, fill, nT);
    } else {
      applySell(tPos, fill, nT - fT);
    }
    // Maker side
    mState.filled += fill;
    const mPos = getPos(pos, makerRow.user_id, marketId, makerRow.outcome);
    if (makerRow.side === "BUY") {
      mState.resUnits -= nM + fM;
      applyBuy(mPos, fill, nM);
    } else {
      mState.resShares -= fill;
      applySell(mPos, fill, nM - fM);
    }
    touchedMakers.set(makerRow.id, mState);

    batch.push(
      db
        .prepare(
          `INSERT INTO trades (id, market_id, taker_order_id, maker_order_id, taker_user_id, maker_user_id, yes_price, shares, pair_type, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(tradeId, marketId, takerId, makerRow.id, user.id, makerRow.user_id, f.yesPrice, fill, pair, at2)
    );

    const buyerPrice = input.side === "BUY" ? pT : pM;
    volumeAdded += fill * (pair === "TRANSFER" ? buyerPrice : UNIT);
    tradeCount += 1;
    lastPrice = f.yesPrice;
    const runningVolume = market.volume_units + volumeAdded;
    batch.push(
      db
        .prepare(
          "INSERT INTO price_history (market_id, yes_price, no_price, volume_units, trade_id, created_at) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(marketId, f.yesPrice, 100 - f.yesPrice, runningVolume, tradeId, at2)
    );

    batch.push(
      ...ledgerMove(
        db,
        {
          userId: user.id,
          dAvail: input.side === "BUY" ? 0 : nT - fT,
          dRes: input.side === "BUY" ? -(nT + fT) : 0,
          type: input.side === "BUY" ? "TRADE_BUY" : "TRADE_SELL",
          idem: `trade:${tradeId}:T`,
          marketId,
          orderId: takerId,
          memo: pair,
        },
        at2
      )
    );
    batch.push(
      ...ledgerMove(
        db,
        {
          userId: makerRow.user_id,
          dAvail: makerRow.side === "BUY" ? 0 : nM - fM,
          dRes: makerRow.side === "BUY" ? -(nM + fM) : 0,
          type: makerRow.side === "BUY" ? "TRADE_BUY" : "TRADE_SELL",
          idem: `trade:${tradeId}:M`,
          marketId,
          orderId: makerRow.id,
          memo: pair,
        },
        at2
      )
    );
    if (fT > 0) batch.push(...ledgerMove(db, { userId: SYSTEM_USER, dAvail: fT, dRes: 0, type: "FEE", idem: `fee:${tradeId}:T`, marketId, orderId: takerId }, at2));
    if (fM > 0) batch.push(...ledgerMove(db, { userId: SYSTEM_USER, dAvail: fM, dRes: 0, type: "FEE", idem: `fee:${tradeId}:M`, marketId, orderId: makerRow.id }, at2));

    if (pair === "MINT") {
      batch.push(...ledgerMove(db, { userId: ESCROW_USER, dAvail: UNIT * fill, dRes: 0, type: "MINT_COLLATERAL", idem: `collat:${tradeId}`, marketId, memo: "Pair collateral" }, at2));
    } else if (pair === "BURN") {
      batch.push(...ledgerMove(db, { userId: ESCROW_USER, dAvail: -UNIT * fill, dRes: 0, type: "BURN_COLLATERAL", idem: `collat:${tradeId}`, marketId, memo: "Pair collateral" }, at2));
    }

    fillRecords.push({ shares: fill, price: f.yesPrice, pairType: pair, tradeId });
  }

  // Maker state transitions, release of leftover reserves on terminal orders
  for (const [id, st] of touchedMakers) {
    const row = st.row;
    const terminal = st.filled >= row.shares;
    const status = terminal ? "FILLED" : "PARTIAL";
    let resUnits = st.resUnits;
    let resShares = st.resShares;
    if (terminal) {
      if (row.side === "BUY" && resUnits > 0) {
        batch.push(...ledgerMove(db, { userId: row.user_id, dAvail: resUnits, dRes: -resUnits, type: "ORDER_RELEASE", idem: `release:${id}`, marketId, orderId: id }, at2));
      }
      if (row.side === "SELL" && resShares > 0) {
        getPos(pos, row.user_id, marketId, row.outcome).reserved -= resShares;
      }
      resUnits = 0;
      resShares = 0;
    }
    batch.push(
      db
        .prepare("UPDATE orders SET filled_shares = ?, reserved_units = ?, reserved_shares = ?, status = ?, updated_at = ?, closed_at = ? WHERE id = ?")
        .bind(st.filled, resUnits, resShares, status, at2, terminal ? at2 : null, id)
    );
    batch.push(
      notifyStmt(
        db,
        row.user_id,
        terminal ? "ORDER_EXECUTED" : "ORDER_PARTIAL",
        terminal ? "Order executed" : "Order partially executed",
        `${st.filled} of ${row.shares} ${row.outcome} shares matched.`,
        `/markets/${market.slug}`,
        at2
      )
    );
  }

  // Taker terminal state
  const remainingShares = input.shares - takerFilled;
  let takerStatus: string;
  let cancelReason: string | null = null;
  let takerResUnits = input.side === "BUY" ? takerRes : 0;
  let takerResShares = input.side === "SELL" ? input.shares - takerFilled : 0;
  if (remainingShares === 0) {
    takerStatus = "FILLED";
  } else if (input.kind === "MARKET") {
    takerStatus = "CANCELLED";
    cancelReason = takerFilled === 0 ? "No liquidity at your price protection." : "Unfilled remainder of market order.";
  } else {
    takerStatus = takerFilled > 0 ? "PARTIAL" : "OPEN";
  }
  const terminalTaker = takerStatus === "FILLED" || takerStatus === "CANCELLED";
  if (terminalTaker) {
    if (input.side === "BUY" && takerResUnits > 0) {
      batch.push(...ledgerMove(db, { userId: user.id, dAvail: takerResUnits, dRes: -takerResUnits, type: "ORDER_RELEASE", idem: `release:${takerId}`, marketId, orderId: takerId }, at2));
    }
    takerResUnits = 0;
    if (input.side === "SELL") {
      getPos(pos, user.id, marketId, input.outcome).reserved -= takerResShares;
      takerResShares = 0;
    }
  }
  batch.push(
    db
      .prepare("UPDATE orders SET filled_shares = ?, reserved_units = ?, reserved_shares = ?, status = ?, cancel_reason = ?, updated_at = ?, closed_at = ? WHERE id = ?")
      .bind(takerFilled, takerResUnits, takerResShares, takerStatus, cancelReason, at2, terminalTaker ? at2 : null, takerId)
  );
  if (takerFilled > 0 || takerStatus !== "OPEN") {
    batch.push(
      notifyStmt(
        db,
        user.id,
        takerStatus === "FILLED" ? "ORDER_EXECUTED" : takerStatus === "PARTIAL" ? "ORDER_PARTIAL" : "ORDER_CANCELLED",
        takerStatus === "FILLED" ? "Order executed" : takerStatus === "PARTIAL" ? "Order partially executed" : "Order cancelled",
        `${takerFilled} of ${input.shares} ${input.outcome} shares matched.`,
        `/markets/${market.slug}`,
        at2
      )
    );
  } else {
    batch.push(notifyStmt(db, user.id, "ORDER_PLACED", "Order placed", `${input.side} ${input.outcome} @ ${input.price}, ${input.shares} shares is resting in the book.`, `/markets/${market.slug}`, at2));
  }

  // Positions
  for (const p of pos.values()) {
    if (p.shares === 0 && p.reserved === 0 && p.cost === 0 && p.realized === 0 && !p.exists) continue;
    batch.push(upsertPositionStmt(db, p, at2));
  }

  batch.push(
    db
      .prepare(
        `UPDATE markets SET volume_units = volume_units + ?, trade_count = trade_count + ?,
          last_yes_price = COALESCE(?, last_yes_price), last_trade_at = CASE WHEN ? > 0 THEN ? ELSE last_trade_at END,
          next_seq = next_seq + 1, updated_at = ?
         WHERE id = ? AND book_version = ?`
      )
      .bind(volumeAdded, tradeCount, lastPrice, tradeCount, at2, at2, marketId, version + 1)
  );

  // Insert the taker row last in terms of FK ordering is not required: it precedes trades above.
  try {
    await db.batch(batch);
  } catch (e) {
    const again = await db.prepare("SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?").bind(user.id, input.idempotencyKey).first<OrderRow>();
    if (again) return json({ order: publicOrder(again), fills: [], replay: true });
    throw e;
  }

  const finalRow = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(takerId).first<OrderRow>();
  return json({
    order: publicOrder(finalRow!),
    fills: fillRecords.map((f) => ({ shares: f.shares, yesPrice: f.price, pairType: f.pairType, tradeId: f.tradeId })),
    replay: false,
    message:
      takerStatus === "FILLED"
        ? "Order filled."
        : takerStatus === "PARTIAL"
          ? "Partially filled. The remainder rests in the book."
          : takerStatus === "CANCELLED"
            ? cancelReason ?? "Order cancelled."
            : "Order placed and resting in the book.",
  });
}

/** Builds statements that terminate an order and release all of its reserves. */
function releaseOrder(db: D1Database, row: OrderRow, pos: Map<string, Pos>, version: number, reason: string, status: string, at: number): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  const remainingUnits = row.reserved_units;
  const remainingShares = row.reserved_shares;
  if (row.side === "BUY" && remainingUnits > 0) {
    out.push(...ledgerMove(db, { userId: row.user_id, dAvail: remainingUnits, dRes: -remainingUnits, type: "ORDER_RELEASE", idem: `release:${row.id}`, marketId: row.market_id, orderId: row.id, memo: reason }, at));
  }
  if (row.side === "SELL" && remainingShares > 0) {
    getPos(pos, row.user_id, row.market_id, row.outcome).reserved -= remainingShares;
  }
  out.push(
    db.prepare("UPDATE orders SET status = ?, reserved_units = 0, reserved_shares = 0, cancel_reason = ?, updated_at = ?, closed_at = ? WHERE id = ?").bind(status, reason, at, at, row.id)
  );
  void version;
  return out;
}

export async function cancelOrder(env: Env, user: SessionUser, orderId: string): Promise<Response> {
  const db = env.DB;
  const row = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(orderId).first<OrderRow>();
  if (!row || row.user_id !== user.id) throw new HttpError(404, "Order not found.", "NOT_FOUND");
  if (row.status !== "OPEN" && row.status !== "PARTIAL") throw new HttpError(409, "This order is no longer open.", "ORDER_NOT_OPEN");
  const market = await db.prepare("SELECT slug, book_version FROM markets WHERE id = ?").bind(row.market_id).first<{ slug: string; book_version: number }>();
  if (!market) throw new HttpError(404, "Market not found.", "NOT_FOUND");
  const at = now();
  const pos = await loadPositions(db, row.market_id, [user.id]);
  const batch: D1PreparedStatement[] = [...versionGuard(db, row.market_id, market.book_version, at)];
  batch.push(...releaseOrder(db, row, pos, market.book_version, "Cancelled by user", "CANCELLED", at));
  for (const p of pos.values()) batch.push(upsertPositionStmt(db, p, at));
  batch.push(notifyStmt(db, user.id, "ORDER_CANCELLED", "Order cancelled", "Your open order was cancelled and its reserved credits or shares were released.", `/markets/${market.slug}`, at));
  await db.batch(batch);
  const fresh = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(orderId).first<OrderRow>();
  return json({ order: publicOrder(fresh!) });
}

export async function quoteOrder(env: Env, marketId: string, url: URL): Promise<Response> {
  const db = env.DB;
  const settings = await getSettings(db);
  const outcome = asEnum(url.searchParams.get("outcome") ?? "YES", "Outcome", ["YES", "NO"] as const);
  const side = asEnum(url.searchParams.get("side") ?? "BUY", "Side", ["BUY", "SELL"] as const);
  const price = asInt(Number(url.searchParams.get("price") ?? 50), "Price", 1, 99);
  const shares = asInt(Number(url.searchParams.get("shares") ?? 1), "Shares", 1, n(settings, "max_order_shares"));
  const feeBps = n(settings, "fee_bps");
  const yes = yesPriceFor(outcome, price);
  const bookSide = bookSideFor(side, outcome);
  const oppositeBook: BookSide = bookSide === "BID" ? "ASK" : "BID";
  const cmp = bookSide === "BID" ? "<=" : ">=";
  const dir = bookSide === "BID" ? "ASC" : "DESC";
  const rows = await db
    .prepare(`SELECT id, user_id, outcome, side, book_side, yes_price, shares, filled_shares, seq, expires_at FROM orders WHERE market_id = ? AND book_side = ? AND status IN ('OPEN','PARTIAL') AND yes_price ${cmp} ? ORDER BY yes_price ${dir}, seq ASC LIMIT ?`)
    .bind(marketId, oppositeBook, yes, MAX_BOOK_ROWS)
    .all<any>();
  const at = now();
  const book: RestingOrder[] = (rows.results ?? [])
    .filter((r: any) => !r.expires_at || r.expires_at > at)
    .map((r: any) => ({ id: r.id, userId: r.user_id, outcome: r.outcome, side: r.side, bookSide: r.book_side, yesPrice: r.yes_price, remaining: r.shares - r.filled_shares, seq: r.seq }));
  const { fills, remaining } = matchYesBook({ outcome, side, bookSide, yesPrice: yes, shares }, book);
  let cost = 0;
  let filled = 0;
  for (const f of fills) {
    const p = yesToOutcomePrice(outcome, f.yesPrice);
    cost += p * f.shares;
    filled += f.shares;
  }
  const avg = filled > 0 ? Math.round((cost / filled) * 100) / 100 : null;
  const fees = feeOf(cost, feeBps);
  const reserve = side === "BUY" ? price * shares + feeReserve(price * shares, feeBps) : shares;
  return json({
    quote: {
      requestedShares: shares,
      fillableShares: filled,
      unfilledShares: remaining,
      averagePrice: avg,
      notionalUnits: cost,
      estimatedFeeUnits: fees,
      reserveUnits: side === "BUY" ? reserve : 0,
      reserveShares: side === "SELL" ? reserve : 0,
      pairTypes: [...new Set(fills.map((f) => f.pairType))],
      crossesOwnOrders: false,
    },
  });
}

export async function getBook(env: Env, marketId: string): Promise<Response> {
  const db = env.DB;
  const rows = await db
    .prepare(
      `SELECT book_side, yes_price, SUM(shares - filled_shares) AS shares, COUNT(*) AS orders
       FROM orders WHERE market_id = ? AND status IN ('OPEN','PARTIAL') GROUP BY book_side, yes_price`
    )
    .bind(marketId)
    .all<{ book_side: BookSide; yes_price: number; shares: number; orders: number }>();
  const bids = (rows.results ?? []).filter((r) => r.book_side === "BID").sort((a, b) => b.yes_price - a.yes_price);
  const asks = (rows.results ?? []).filter((r) => r.book_side === "ASK").sort((a, b) => a.yes_price - b.yes_price);
  const last = await db.prepare("SELECT last_yes_price FROM markets WHERE id = ?").bind(marketId).first<{ last_yes_price: number | null }>();
  return json({
    yes: {
      bids: bids.slice(0, 20).map((r) => ({ price: r.yes_price, shares: r.shares, orders: r.orders })),
      asks: asks.slice(0, 20).map((r) => ({ price: r.yes_price, shares: r.shares, orders: r.orders })),
    },
    bestBid: bids[0]?.yes_price ?? null,
    bestAsk: asks[0]?.yes_price ?? null,
    lastPrice: last?.last_yes_price ?? null,
  });
}

export async function listMarketTrades(env: Env, marketId: string): Promise<Response> {
  const rows = await env.DB.prepare(
    "SELECT yes_price, shares, pair_type, created_at FROM trades WHERE market_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50"
  ).bind(marketId).all();
  return json({ trades: rows.results ?? [] });
}

export async function listMyOrders(env: Env, user: SessionUser, url: URL): Promise<Response> {
  const scope = url.searchParams.get("scope") === "open" ? "open" : "all";
  const sql =
    scope === "open"
      ? "SELECT o.*, m.question, m.slug FROM orders o JOIN markets m ON m.id = o.market_id WHERE o.user_id = ? AND o.status IN ('OPEN','PARTIAL') ORDER BY o.created_at DESC LIMIT 200"
      : "SELECT o.*, m.question, m.slug FROM orders o JOIN markets m ON m.id = o.market_id WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 200";
  const rows = await env.DB.prepare(sql).bind(user.id).all<any>();
  return json({
    orders: (rows.results ?? []).map((r: any) => ({ ...publicOrder(r), marketQuestion: r.question, marketSlug: r.slug })),
  });
}

export async function listMyPositions(env: Env, user: SessionUser, url: URL): Promise<Response> {
  const scope = url.searchParams.get("scope") === "closed" ? "closed" : "open";
  const cond = scope === "open" ? "p.shares > 0" : "p.shares = 0 AND (p.realized_units <> 0 OR p.settled_at IS NOT NULL)";
  const rows = await env.DB.prepare(
    `SELECT p.outcome, p.shares, p.reserved_shares, p.cost_units, p.realized_units, p.settled_at, p.updated_at,
            m.id AS market_id, m.slug, m.question, m.status, m.outcome AS market_outcome, m.last_yes_price
     FROM positions p JOIN markets m ON m.id = p.market_id
     WHERE p.user_id = ? AND ${cond} ORDER BY p.updated_at DESC LIMIT 200`
  ).bind(user.id).all<any>();
  return json({
    positions: (rows.results ?? []).map((r: any) => {
      const markPrice = r.last_yes_price === null ? null : yesToOutcomePrice(r.outcome, r.last_yes_price);
      const marketValue = markPrice === null ? null : markPrice * r.shares;
      const unrealized = marketValue === null || r.shares === 0 ? null : marketValue - r.cost_units;
      return {
        marketId: r.market_id,
        marketSlug: r.slug,
        question: r.question,
        marketStatus: r.status,
        marketOutcome: r.market_outcome,
        outcome: r.outcome,
        shares: r.shares,
        reservedShares: r.reserved_shares,
        avgPriceUnits: r.shares > 0 ? Math.round(r.cost_units / r.shares) : null,
        costUnits: r.cost_units,
        markPriceUnits: r.shares > 0 ? markPrice : null,
        marketValueUnits: r.shares > 0 ? marketValue : null,
        unrealizedUnits: unrealized,
        realizedUnits: r.realized_units,
        settledAt: r.settled_at,
      };
    }),
  });
}

export async function listMyTrades(env: Env, user: SessionUser): Promise<Response> {
  const rows = await env.DB.prepare(
    `SELECT t.id, t.yes_price, t.shares, t.pair_type, t.created_at, t.taker_user_id, t.maker_user_id,
            t.taker_order_id, t.maker_order_id, m.slug, m.question,
            CASE WHEN t.taker_user_id = ? THEN o1.outcome ELSE o2.outcome END AS my_outcome,
            CASE WHEN t.taker_user_id = ? THEN o1.side ELSE o2.side END AS my_side
     FROM trades t JOIN markets m ON m.id = t.market_id
     JOIN orders o1 ON o1.id = t.taker_order_id JOIN orders o2 ON o2.id = t.maker_order_id
     WHERE t.taker_user_id = ? OR t.maker_user_id = ?
     ORDER BY t.created_at DESC, t.rowid DESC LIMIT 300`
  ).bind(user.id, user.id, user.id, user.id).all<any>();
  return json({
    trades: (rows.results ?? []).map((r: any) => ({
      id: r.id,
      marketSlug: r.slug,
      question: r.question,
      outcome: r.my_outcome,
      side: r.my_side,
      yesPrice: r.yes_price,
      priceUnits: r.my_outcome === "YES" ? r.yes_price : 100 - r.yes_price,
      shares: r.shares,
      pairType: r.pair_type,
      createdAt: r.created_at,
    })),
  });
}


export async function cancelMarketOrdersChunk(db: D1Database, marketId: string, reason: string, limit = 20): Promise<number> {
  const market = await db.prepare("SELECT book_version FROM markets WHERE id = ?").bind(marketId).first<{ book_version: number }>();
  if (!market) return 0;
  const rows = await db
    .prepare("SELECT * FROM orders WHERE market_id = ? AND status IN ('OPEN','PARTIAL') ORDER BY seq ASC LIMIT ?")
    .bind(marketId, limit)
    .all<OrderRow>();
  const list = rows.results ?? [];
  if (list.length === 0) return 0;
  const at = now();
  const pos = await loadPositions(db, marketId, list.map((r) => r.user_id));
  const batch: D1PreparedStatement[] = [...versionGuard(db, marketId, market.book_version, at)];
  for (const row of list) batch.push(...releaseOrder(db, row, pos, market.book_version, reason, "CANCELLED", at));
  for (const p of pos.values()) batch.push(upsertPositionStmt(db, p, at));
  await db.batch(batch);
  return list.length;
}
