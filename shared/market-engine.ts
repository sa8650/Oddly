/**
 * Oddly — Constant-Product Market Maker (CPMM) engine for binary YES/NO markets.
 *
 * Pure, deterministic, integer-based math. Safe to import from both the
 * Cloudflare Worker (Pages Function) and Node (tests). No DOM / Worker APIs.
 *
 * Model (constant-product, polymarket-style)
 * ----------------------------------------
 * Each market holds two reserves of scaled shares — YES and NO — stored as
 * integers scaled by SHARE_SCALE. The invariant is
 *
 *     YES_inventory * NO_inventory = k  (constant)
 *
 * BUY  b shares of side X:  the user pays c credits; the pool mints c pairs of
 *        YES+NO; then the pool gives the user b shares of side X.
 *          new YES = Y + c - b   (side X=YES)
 *          new NO  = N + c
 *        invariant: (Y + c - b) * (N + c) = k   → solve for c.
 *
 * SELL b shares of side X:  the user gives the pool b shares; the pool gives
 *        the user c credits.
 *          new YES = Y + b - c   (side X=YES)
 *          new NO  = N - c
 *        invariant: (Y + b - c) * (N - c) = k   → solve for c.
 *
 * Prices (basis points):
 *   p_yes = NO / (YES + NO)      p_no = YES / (YES + NO)
 *
 * All reserves are BigInt (scaled) — no floating point anywhere.
 * Credits are expressed in integer whole credits (SHARE_SCALE = 1e6 ⇒ plain
 * credits = scaled / 1e6).
 */

export const SHARE_SCALE = 1_000_000n;
export const BPS = 10_000n;

/** Default initial liquidity, in credits (converted to scaled reserves). */
export const DEFAULT_LIQUIDITY_CREDITS = 20_000;

export interface Reserves {
  /** Scaled YES share units held by the AMM. */
  yes: bigint;
  /** Scaled NO share units held by the AMM. */
  no: bigint;
}

export interface TradeQuote {
  /** Scaled shares that will change hands (b). */
  shares: bigint;
  /** Integer credits moved (spent for BUY, received for SELL). */
  credits: bigint;
  /** Effective average fill price in basis points (1 credit = 10000 bps). */
  avgPriceBps: number;
  /** New reserves after the trade. */
  reserves: Reserves;
}

/** Integer square root — floor of sqrt(n) for n ≥ 0. */
function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("isqrt: negative argument");
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (y + n / y) / 2n;
  }
  return x;
}

/** Nearest integer sqrt adjusted to round DOWN. */
function isqrtFloor(n: bigint): bigint {
  const r = isqrt(n);
  let x = r;
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
}

/**
 * Solve x² + a·x + c = 0 (smaller real root, rounded DOWN) for x.
 * We always keep the invariant non-violating for the pool side (conservative).
 */
function solveQuadraticFloor(a: bigint, c: bigint): bigint {
  // x = (-a + sqrt(a² - 4c)) / 2 — always the larger root for u = -x... let's
  // avoid complex logic: use brute/Newton on the function f(y) = y² + a*y + c
  // with y ≥ 0.
  // f is monotonic for y ≥ 0 when a ≥ 0... For a < 0 we still evaluate.
  // Find largest y ≥ 0 with f(y) <= 0.
  const disc = a * a - 4n * c;
  if (disc < 0n) return 0n;
  const sqrt = isqrtFloor(disc);
  // Two candidate roots: (-a ± sqrt)/2. We want the root in y ≥ 0.
  let y = (-a + sqrt) / 2n;
  // Ensure floor property.
  while (y > 0n && y * y + a * y + c > 0n) y--;
  while ((y + 1n) * (y + 1n) + a * (y + 1n) + c <= 0n) y++;
  return y;
}

/**
 * BUY `shares` of side X (own=Y or N depending on side) from the pool.
 * Returns the new inventory levels (scaled) and plain-credit cost.
 */
function buyTrade(own: bigint, other: bigint, shares: bigint): { newOwn: bigint; newOther: bigint; cost: bigint } {
  const k = own * other;
  // Invariants: (Y + c - b)(N + c) = k, Y=own, N=other.
  // Let z = other + c. new YES = Y - N - b + z = z + (own - other - shares).
  const h = own - other - shares; // constant per state
  // z² + h*z - k = 0 → z ≥ 0.
  const z = solveQuadraticFloor(h, -k);
  // cost in scaled units:
  const costScaled = z - other;
  const newOwn = z + h;
  const newOther = z;
  return { newOwn, newOther, cost: (costScaled + SHARE_SCALE - 1n) / SHARE_SCALE };
}

/**
 * SELL `shares` of side X from the pool.
 * Returns new inventory levels and proceeds (plain credits).
 */
function sellTrade(own: bigint, other: bigint, shares: bigint): { newOwn: bigint; newOther: bigint; proceeds: bigint } {
  const k = own * other;
  // Invariant: (Y + b - c)(N - c) = k, where z = N - c (new other side).
  // new YES = Y + b - (N - z) = z + (Y - N + b) = z + (other-other...) → h' = own - other + shares.
  const h = own - other + shares; // constant per state
  const k_ = -k; // move to constant form
  // z² + h·z - k = 0 → z ≥ 0 (smaller root).
  const z = solveQuadraticFloor(h, k_);
  const proceedsScaled = other - z;
  const newOwn = z + h;
  const newOther = z;
  return { newOwn, newOther, proceeds: proceedsScaled / SHARE_SCALE };
}

/** YES probability in basis points (0..10000). */
export function yesPriceBps(r: Reserves): number {
  const total = r.yes + r.no;
  if (total === 0n) return 5000;
  return Number((r.no * BPS) / total);
}

/** NO probability in basis points (0..10000). */
export function noPriceBps(r: Reserves): number {
  const total = r.yes + r.no;
  if (total === 0n) return 5000;
  return Number((r.yes * BPS) / total);
}

/** Convert a credit amount into scaled shares (for initial liquidity seeding). */
export function creditsToShares(credits: number | bigint): bigint {
  return BigInt(credits) * SHARE_SCALE;
}

/** Cost, in integer credits, to BUY `shares` of outcome X. Rounds UP. */
export function costToBuy(own: bigint, other: bigint, shares: bigint): bigint {
  if (shares <= 0n) return 0n;
  if (shares >= own) throw new Error("Trade too large: would drain the reserve.");
  const { cost } = buyTrade(own, other, shares);
  return cost;
}

/** Scaled shares obtainable for `credits` spent BUYING outcome X. Rounds DOWN. */
export function sharesForCost(own: bigint, other: bigint, credits: bigint): bigint {
  if (credits <= 0n) return 0n;
  // cost(b) is monotone in b. Bisect for max b with cost(b) <= credits.
  const costOf = (b: bigint): bigint => costToBuy(own, other, b);
  let lo = 0n;
  let hi = own;
  let best = 0n;
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2n;
    if (mid <= 0n) break;
    if (costOf(mid) <= credits) {
      best = mid;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  if (best <= 0n) return 0n;
  while (best > 0n && costOf(best) > credits) best--;
  return best;
}

/** Proceeds, in integer credits, from SELLING `shares` of outcome X. Rounds DOWN. */
export function proceedsForSell(own: bigint, other: bigint, shares: bigint): bigint {
  if (shares <= 0n) return 0n;
  const { proceeds } = sellTrade(own, other, shares);
  return proceeds; // already plain credits (floor) — no rounding up
}

/** Quote a BUY — returns shares-scaled trade + credits + new reserves + avg price. */
export function quoteBuy(reserves: Reserves, side: "YES" | "NO", shares: bigint): TradeQuote {
  const own = side === "YES" ? reserves.yes : reserves.no;
  const other = side === "YES" ? reserves.no : reserves.yes;
  const { newOwn, newOther, cost } = buyTrade(own, other, shares);
  const newReserves: Reserves =
    side === "YES"
      ? { yes: newOwn, no: newOther }
      : { yes: newOther, no: newOwn };
  const plainShares = shares / SHARE_SCALE;
  const avgPriceBps = shares > 0n ? Number((cost * BPS) / plainShares) : 0;
  return { shares, credits: cost, avgPriceBps, reserves: newReserves };
}

/** Quote a SELL — returns shares-scaled trade + credits + new reserves + avg price. */
export function quoteSell(reserves: Reserves, side: "YES" | "NO", shares: bigint): TradeQuote {
  const own = side === "YES" ? reserves.yes : reserves.no;
  const other = side === "YES" ? reserves.no : reserves.yes;
  const { newOwn, newOther, proceeds } = sellTrade(own, other, shares);
  const newReserves: Reserves =
    side === "YES"
      ? { yes: newOwn, no: newOther }
      : { yes: newOther, no: newOwn };
  const plainShares = shares / SHARE_SCALE;
  const avgPriceBps = shares > 0n ? Number((proceeds * BPS) / plainShares) : 0;
  return { shares, credits: proceeds, avgPriceBps, reserves: newReserves };
}

/** Compute the net settlement payout (in credits) for a position at resolution. */
export function settlementPayout(
  side: "YES" | "NO",
  shares: bigint,
  avgPriceBps: number,
  outcome: "YES" | "NO" | "VOID"
): bigint {
  const shareUnits = Number(shares) / Number(SHARE_SCALE);
  if (outcome === "VOID") {
    const cost = (shareUnits * avgPriceBps) / 10000;
    return BigInt(Math.round(cost));
  }
  if (outcome === side) return BigInt(Math.round(shareUnits));
  return 0n;
}

/** Scaled reserve pair from a credit liquidity value (yes == no == L). */
export function initialReserves(liquidityCredits: number): Reserves {
  const L = creditsToShares(liquidityCredits);
  return { yes: L, no: L };
}

/** Clamp a number between min and max. */
export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** Convert scaled shares (bigint) to a human number of shares. */
export function toSharesNumber(scaled: bigint): number {
  return Number(scaled) / Number(SHARE_SCALE);
}

/** Format basis points as a percentage string, e.g. 5256 -> "52.56%". */
export function bpsToPercent(bps: number, digits = 0): string {
  return (bps / 100).toFixed(digits) + "%";
}
