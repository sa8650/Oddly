/**
 * Oddly backend — transaction ledger & atomic balance updates.
 *
 * All balance changes go through applyLedger(), which writes the immutable
 * credit_ledger row AND updates user_balances inside a single D1 batch
 * (atomic). A CHECK (balance >= 0) constraint guarantees no balance can go
 * negative; if an update would violate it, the whole batch rolls back and
 * applyLedger throws InsufficientFunds. UNIQUE(idempotency_key) prevents
 * duplicate processing of retried requests.
 */

import { now, shortId } from "./core.ts";
import { ApiError } from "./http.ts";

export type LedgerType =
  | "signup_reward"
  | "promotional_reward"
  | "market_purchase"
  | "market_sale"
  | "market_settlement"
  | "market_refund"
  | "user_transfer"
  | "admin_adjustment";

export interface LedgerEntry {
  user_id: string;
  type: LedgerType;
  /** Integer credits. Positive = credit, negative = debit. */
  amount: number;
  market_id?: string | null;
  order_id?: string | null;
  description: string;
  idempotency_key?: string | null;
  metadata?: object;
}

export async function readBalance(db: D1Database, user_id: string): Promise<number> {
  const row = await db.prepare("SELECT balance FROM user_balances WHERE user_id = ?").bind(user_id).first();
  return row ? (row as any).balance : 0;
}

/**
 * Build the D1 prepared statements for ledger entries WITHOUT executing them,
 * so callers can compose them into a larger atomic batch (e.g. trades that also
 * mutate market state). Order: all ledger inserts first (which read the current
 * balance via subquery), then all balance updates, so the subqueries observe
 * the pre-update balance. One entry per distinct user. Returns the statements.
 */
export function buildLedgerStatements(db: D1Database, entries: LedgerEntry[]): any[] {
  const seen = new Set<string>();
  const statements: any[] = [];
  for (const e of entries) {
    if (seen.has(e.user_id)) {
      throw new ApiError(500, "ledger_conflict", "Multiple ledger entries for the same user in one call");
    }
    seen.add(e.user_id);
    const amount = Math.round(e.amount);
    const txnId = shortId("txn");
    const meta = e.metadata ? JSON.stringify(e.metadata) : null;
    const idem = e.idempotency_key ?? null;
    statements.push(
      db
        .prepare(
          `INSERT INTO credit_ledger
            (txn_id, user_id, type, amount, prev_balance, new_balance, market_id, order_id, status, description, metadata, idempotency_key, created_at)
           VALUES (?, ?, ?, ?, (SELECT balance FROM user_balances WHERE user_id = ?), (SELECT balance FROM user_balances WHERE user_id = ?) + ?, ?, ?, 'completed', ?, ?, ?, ?)`
        )
        .bind(
          txnId,
          e.user_id,
          e.type,
          amount,
          e.user_id,
          e.user_id,
          amount,
          e.market_id ?? null,
          e.order_id ?? null,
          e.description,
          meta,
          idem,
          now()
        )
    );
  }
  for (const e of entries) {
    const amount = Math.round(e.amount);
    statements.push(
      db
        .prepare(
          `UPDATE user_balances
              SET balance = balance + ?,
                  total_earned = total_earned + MAX(0, ?),
                  total_spent = total_spent + MAX(0, -?),
                  lifetime_volume = lifetime_volume + ABS(?),
                  updated_at = ?
            WHERE user_id = ?`
        )
        .bind(amount, amount, amount, amount, now(), e.user_id)
    );
  }
  return statements;
}

/**
 * Apply one or more ledger entries atomically. Each entry must reference a
 * distinct user. Throws ApiError on insufficient funds or constraint violation.
 */
export async function applyLedger(db: D1Database, entries: LedgerEntry[]): Promise<void> {
  if (entries.length === 0) return;
  try {
    await db.batch(buildLedgerStatements(db, entries));
  } catch (err: any) {
    const msg = String(err?.message || err);
    if (/CHECK|constraint|balance/.test(msg)) {
      throw new ApiError(400, "insufficient_funds", "Insufficient credits for this operation");
    }
    if (/UNIQUE|idempotency/.test(msg)) {
      return; // Already processed — idempotent.
    }
    throw new ApiError(500, "ledger_failed", "Ledger update failed: " + msg);
  }
}

/** Grant promotional/signup credits (positive balance change). */
export async function grantCredits(
  db: D1Database,
  entry: Omit<LedgerEntry, "amount"> & { amount: number }
): Promise<void> {
  if (entry.amount <= 0) return;
  await applyLedger(db, [entry]);
}
