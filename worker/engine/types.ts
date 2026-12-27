// Domain types for the Oddly binary trading engine.
// Accounting unit: 1 Credit = 100 units. A share prices between 1 and 99 units and
// pays 100 units if its outcome resolves true. All money arithmetic is integer-based.

export type Outcome = "YES" | "NO";
export type Side = "BUY" | "SELL";
export type OrderKind = "LIMIT" | "MARKET";

export const UNIT = 100;
export const MIN_PRICE = 1;
export const MAX_PRICE = 99;

export function clampPrice(p: number): number {
  if (Number.isNaN(p)) return MIN_PRICE;
  return Math.max(MIN_PRICE, Math.min(MAX_PRICE, Math.round(p)));
}

export function unitsToCredits(units: number): string {
  return (units / UNIT).toFixed(2);
}

export function creditsToUnits(credits: number): number {
  return Math.round(credits * UNIT);
}

/** Integer fee: floor(notional * bps / 10000). Notional is in units. */
export function feeOf(notionalUnits: number, bps: number): number {
  return Math.floor((notionalUnits * bps) / 10000);
}

/** Fee reserved up front for a buy order at its limit price. Ceiling keeps reserves safe. */
export function feeReserve(notionalUnits: number, bps: number): number {
  return Math.ceil((notionalUnits * bps) / 10000);
}
