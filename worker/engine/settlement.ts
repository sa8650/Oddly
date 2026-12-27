import { Outcome, UNIT } from "./types";

export type ResolutionOutcome = "YES" | "NO" | "CANCELLED";

export interface SettlementPosition {
  userId: string;
  outcome: Outcome;
  shares: number;
  costUnits: number;
}

export interface SettlementEntry {
  userId: string;
  outcome: Outcome;
  shares: number;
  costUnits: number;
  payoutUnits: number;
  realizedUnits: number;
}

/**
 * Pure settlement calculation for one market.
 *  - YES resolution: YES shares redeem at 100 units each, NO shares at 0.
 *  - NO resolution:  NO shares redeem at 100 units each, YES shares at 0.
 *  - CANCELLED:      every share redeems at 50 units (50/50 split), so escrow reconciles exactly.
 * Realized P/L for a position is payout minus cost basis.
 */
export function settle(positions: SettlementPosition[], outcome: ResolutionOutcome): SettlementEntry[] {
  return positions
    .filter((p) => p.shares > 0)
    .map((p) => {
      let payout = 0;
      if (outcome === "CANCELLED") payout = (UNIT / 2) * p.shares;
      else if (outcome === p.outcome) payout = UNIT * p.shares;
      return {
        userId: p.userId,
        outcome: p.outcome,
        shares: p.shares,
        costUnits: p.costUnits,
        payoutUnits: payout,
        realizedUnits: payout - p.costUnits,
      };
    });
}
