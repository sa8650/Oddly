/**
 * Oddly backend — market settlement & refunds (idempotent).
 *
 * Resolving a market pays winning-side positions 1 credit per share (integer)
 * and marks positions resolved. Cancelling refunds the cost basis to every
 * open position. Both paths are idempotent (UNIQUE constraints) and recorded
 * in market_settlements + admin-visible audit rows.
 */

import { now, uuid, getRow, allRows, run } from "./core.ts";
import { ApiError } from "./http.ts";
import { settlementPayout, SHARE_SCALE } from "../../shared/market-engine.ts";
import { buildLedgerStatements, LedgerEntry } from "./ledger.ts";

const big = (n: number | bigint) => BigInt(Math.round(Number(n)));

export interface SettlementResult {
  market_id: string;
  outcome: "YES" | "NO" | "VOID";
  resolved_by?: string;
  users_paid: number;
  total_paid: number;
}

/**
 * Settle a market. `outcome` is "YES" | "NO" | "VOID" (VOID refunds cost basis).
 * Called by the admin resolution flow. Idempotent: positions already marked
 * resolved/refunded are skipped.
 */
export async function settleMarket(
  db: D1Database,
  marketId: string,
  outcome: "YES" | "NO" | "VOID",
  resolvedBy: string,
  opts: { explanation?: string; evidenceUrl?: string } = {}
): Promise<SettlementResult> {
  const market = await getRow(db, "SELECT * FROM markets WHERE id = ?", [marketId]);
  if (!market) throw new ApiError(404, "market_not_found", "Market not found");
  if (market.status === "resolved" || market.status === "cancelled") {
    throw new ApiError(409, "already_settled", `Market is already ${market.status}`);
  }

  const nowTs = now();

  // Open positions for this market.
  const positions = await allRows(
    db,
    "SELECT * FROM positions WHERE market_id = ? AND status = 'open'",
    [marketId]
  );

  // One settlement row + ledger entry per position.
  const stmts: any[] = [];
  const ledgerEntries: LedgerEntry[] = [];
  for (const p of positions) {
    const payout = settlePayoutFor(p as any, outcome);
    const alreadyPaid = await getRow(
      db,
      "SELECT id FROM market_settlements WHERE market_id = ? AND user_id = ? AND position_side = ?",
      [marketId, p.user_id, p.side]
    );
    if (alreadyPaid) continue;
    const txnId = uuid();
    // Position status + payout record.
    stmts.push(
      db
        .prepare(
          `INSERT INTO market_settlements (id, market_id, user_id, position_side, shares, payout_credits, txn_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(uuid(), marketId, p.user_id, p.side, Number(p.shares), Number(payout), txnId, nowTs)
    );
    stmts.push(
      db
        .prepare(
          `UPDATE positions SET status = ?, updated_at = ? WHERE user_id = ? AND market_id = ? AND side = ?`
        )
        .bind(outcome === "VOID" ? "refunded" : "resolved", nowTs, p.user_id, marketId, p.side)
    );
    if (payout > 0n) {
      ledgerEntries.push({
        user_id: p.user_id,
        type: outcome === "VOID" ? "market_refund" : "market_settlement",
        amount: Number(payout),
        market_id: marketId,
        description:
          outcome === "VOID"
            ? `Refunded cost basis after market cancellation`
            : `Settlement payout: ${p.side} position won`,
        metadata: { outcome, position_side: p.side, shares: Number(p.shares) },
      });
    }
  }

  // Market row update.
  stmts.push(
    db
      .prepare(
        `UPDATE markets
            SET status = ?, outcome = ?, resolved_at = ?, resolution_explanation = ?, resolution_evidence = ?, updated_at = ?
          WHERE id = ?`
      )
      .bind(
        outcome === "VOID" ? "cancelled" : "resolved",
        outcome,
        nowTs,
        opts.explanation ?? null,
        opts.evidenceUrl ?? null,
        nowTs,
        marketId
      )
  );

  // Resolution record (audit trail).
  stmts.push(
    db
      .prepare(
        `INSERT INTO market_resolutions (id, market_id, outcome, resolved_by, explanation, evidence_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(uuid(), marketId, outcome, resolvedBy, opts.explanation ?? null, opts.evidenceUrl ?? null, nowTs)
  );

  // In-app notifications to affected users (best-effort).
  const notifUsers = new Set<string>();
  for (const p of positions) {
    if (notifUsers.has(p.user_id)) continue;
    notifUsers.add(p.user_id);
    stmts.push(
      db
        .prepare(
          `INSERT INTO notifications (id, user_id, type, title, body, link, created_at)
           VALUES (?, ?, 'market_resolved', ?, ?, ?, ?)`
        )
        .bind(
          uuid(),
          p.user_id,
          outcome === "VOID" ? "Market cancelled" : "Market resolved",
          outcome === "VOID"
            ? `A market you held a position in was cancelled. Your position was refunded.`
            : `A market you held a position in resolved as ${outcome}. Your payout reflects the outcome.`,
          `/markets/${marketId}`,
          nowTs
        )
    );
  }

  if (ledgerEntries.length > 0) {
    stmts.push(...buildLedgerStatements(db, ledgerEntries));
  }

  await db.batch(stmts);

  const total = ledgerEntries.reduce((s, e) => s + e.amount, 0);
  return {
    market_id: marketId,
    outcome,
    resolved_by: resolvedBy,
    users_paid: ledgerEntries.length,
    total_paid: total,
  };
}

/** Compute the payout for one position. */
function settlePayoutFor(
  p: { side: string; shares: number; avg_price_bps: number },
  outcome: "YES" | "NO" | "VOID"
): bigint {
  return settlementPayout(p.side as "YES" | "NO", big(p.shares), Number(p.avg_price_bps) || 0, outcome);
}

/** Cancel a market: same as settle with VOID (refund). */
export async function cancelMarket(
  db: D1Database,
  marketId: string,
  by: string,
  reason?: string
): Promise<SettlementResult> {
  return settleMarket(db, marketId, "VOID", by, { explanation: reason || "Market cancelled by administrator" });
}

/** Resolve a market as YES or NO. */
export async function resolveMarket(
  db: D1Database,
  marketId: string,
  outcome: "YES" | "NO",
  by: string,
  opts: { explanation?: string; evidenceUrl?: string }
): Promise<SettlementResult> {
  return settleMarket(db, marketId, outcome, by, opts);
}
