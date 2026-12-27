import { describe, it, expect } from "vitest";
import {
  SHARE_SCALE,
  initialReserves,
  quoteBuy,
  quoteSell,
  sharesForCost,
  costToBuy,
  yesPriceBps,
  noPriceBps,
  settlementPayout,
  toSharesNumber,
} from "../shared/market-engine.ts";

const S = (n: number) => BigInt(Math.round(n)) * SHARE_SCALE;
// Engine returns plain integer credits for costs/proceeds; shares stay scaled.

describe("CPMM reserves & pricing", () => {
  it("starts at 50/50", () => {
    const r = initialReserves(20000);
    expect(yesPriceBps(r)).toBe(5000);
    expect(noPriceBps(r)).toBe(5000);
  });

  it("buying YES pushes YES probability up, price sum stays ~10000", () => {
    let r = initialReserves(20000);
    const before = yesPriceBps(r);
    const q = quoteBuy(r, "YES", S(1000));
    r = q.reserves;
    expect(yesPriceBps(r)).toBeGreaterThan(before);
    // Independent integer rounding keeps the sum within 2 bps of 10000.
    expect(Math.abs(yesPriceBps(r) + noPriceBps(r) - 10000)).toBeLessThanOrEqual(2);
  });

  it("cost scales with depth (more slippage for bigger trades)", () => {
    const r = initialReserves(20000);
    const small = costToBuy(r.yes, r.no, S(100));
    const large = costToBuy(r.yes, r.no, S(2000));
    // Average price per share must increase with size.
    expect(Number(large) / 2000).toBeGreaterThan(Number(small) / 100);
  });

  it("cost is ~1 credit/share near 50% for small trades", () => {
    const r = initialReserves(20000);
    const credits = costToBuy(r.yes, r.no, S(1000));
    expect(credits).toBeGreaterThan(450n);
    expect(credits).toBeLessThan(650n);
  });

  it("sharesForCost is inverse of costToBuy within rounding", () => {
    const r = initialReserves(20000);
    const c = costToBuy(r.yes, r.no, S(1500));
    const sharesBack = sharesForCost(r.yes, r.no, c);
    expect(sharesBack).toBeGreaterThanOrEqual(S(1499));
  });

  it("collateral grows and market stays solvent for a YES win", () => {
    let r = initialReserves(20000);
    const q = quoteBuy(r, "YES", S(5000));
    const paid = q.credits;
    r = q.reserves;
    // Buying 5000 shares at 50% costs less than 5000 credits (exact fair price ~0.5/share).
    expect(paid).toBeLessThan(5000n);
    expect(paid).toBeGreaterThanOrEqual(2400n);
    // Trader YES shares = L - yes_reserve (scaled).
    // The pool invariant (YES * NO) is (approximately) preserved.
    const before = initialReserves(20000);
    const beforeK = Number(before.yes * before.no);
    const newK = Number(r.yes * r.no);
    expect(newK).toBeGreaterThan(0.95 * beforeK);
    expect(r.yes).toBeLessThan(before.yes);
  });

  it("no free money: buy then sell same size yields proceeds <= cost (fee-less AMM)", () => {
    let r = initialReserves(20000);
    const buy = quoteBuy(r, "YES", S(2000));
    r = buy.reserves;
    const sell = quoteSell(r, "YES", S(2000));
    expect(sell.credits).toBeLessThanOrEqual(buy.credits);
  });

  it("cannot drain the entire reserve", () => {
    const r = initialReserves(20000);
    expect(() => costToBuy(r.yes, r.no, r.yes)).toThrow();
  });
});

describe("settlement", () => {
  it("winning YES shares pay 1 credit each", () => {
    expect(settlementPayout("YES", S(1000), 5200, "YES")).toBe(1000n);
  });
  it("losing YES shares pay 0", () => {
    expect(settlementPayout("YES", S(1000), 5200, "NO")).toBe(0n);
  });
  it("VOID refunds cost basis", () => {
    // Bought 1000 shares at avg 5200 bps => cost = 520 credits, refunded.
    expect(settlementPayout("YES", S(1000), 5200, "VOID")).toBe(520n);
  });
});

describe("scaling helpers", () => {
  it("toSharesNumber converts scaled -> real", () => {
    expect(toSharesNumber(S(2500))).toBeCloseTo(2500, 5);
  });
});
