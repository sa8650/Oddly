import type { Outcome, Side } from "./types";

/**
 * Binary YES/NO central limit order book, expressed in YES-price space.
 *
 * Every order maps to one of two book sides at a YES-denominated price:
 *   BUY  YES @ p  -> BID @ p
 *   SELL NO  @ q  -> BID @ (100 - q)
 *   SELL YES @ p  -> ASK @ p
 *   BUY  NO  @ q  -> ASK @ (100 - q)
 *
 * A BID crosses an ASK when bid.yesPrice >= ask.yesPrice. The execution YES price
 * is always the resting (maker) order's YES price. Priority is price-then-time.
 *
 * A crossing pair is classified by the intents of its two sides:
 *   same outcome, opposite sides  -> TRANSFER (existing shares change hands)
 *   opposite outcomes, both BUY   -> MINT     (new YES+NO pair is created, collateral 100)
 *   opposite outcomes, both SELL  -> BURN     (a YES+NO pair is destroyed, collateral 100 released)
 */

export type BookSide = "BID" | "ASK";
export type PairType = "TRANSFER" | "MINT" | "BURN";

export interface RestingOrder {
  id: string;
  userId: string;
  outcome: Outcome;
  side: Side;
  bookSide: BookSide;
  yesPrice: number;
  remaining: number;
  seq: number;
}

export interface TakerIntent {
  outcome: Outcome;
  side: Side;
  bookSide: BookSide;
  yesPrice: number;
  shares: number;
}

export interface Fill {
  maker: RestingOrder;
  shares: number;
  yesPrice: number;
  pairType: PairType;
}

export function yesToOutcomePrice(outcome: Outcome, yesPrice: number): number {
  return outcome === "YES" ? yesPrice : 100 - yesPrice;
}

export function bookSideFor(side: Side, outcome: Outcome): BookSide {
  return (side === "BUY") === (outcome === "YES") ? "BID" : "ASK";
}

export function yesPriceFor(outcome: Outcome, price: number): number {
  return outcome === "YES" ? price : 100 - price;
}

export function pairTypeFor(a: { outcome: Outcome; side: Side }, b: { outcome: Outcome; side: Side }): PairType {
  if (a.outcome === b.outcome) {
    if (a.side === b.side) throw new Error("Same-side orders on the same outcome cannot cross.");
    return "TRANSFER";
  }
  if (a.side === "BUY" && b.side === "BUY") return "MINT";
  if (a.side === "SELL" && b.side === "SELL") return "BURN";
  throw new Error("Invalid crossing pair for binary book.");
}

export function crosses(taker: TakerIntent, maker: RestingOrder): boolean {
  if (maker.bookSide === taker.bookSide) return false;
  return taker.bookSide === "BID" ? maker.yesPrice <= taker.yesPrice : maker.yesPrice >= taker.yesPrice;
}

/** Returns crossing makers in strict price-time priority, without mutating the input. */
export function prioritized(taker: TakerIntent, book: RestingOrder[]): RestingOrder[] {
  const eligible = book.filter((m) => m.remaining > 0 && crosses(taker, m));
  return eligible.sort((x, y) => {
    if (x.yesPrice !== y.yesPrice) {
      return taker.bookSide === "BID" ? x.yesPrice - y.yesPrice : y.yesPrice - x.yesPrice;
    }
    return x.seq - y.seq;
  });
}

export function matchYesBook(taker: TakerIntent, book: RestingOrder[]): { fills: Fill[]; remaining: number } {
  let remaining = taker.shares;
  const fills: Fill[] = [];
  for (const m of prioritized(taker, book)) {
    if (remaining <= 0) break;
    const shares = Math.min(remaining, m.remaining);
    fills.push({
      maker: m,
      shares,
      yesPrice: m.yesPrice,
      pairType: pairTypeFor(taker, m),
    });
    remaining -= shares;
  }
  return { fills, remaining };
}
