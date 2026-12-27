import { matchYesBook, bookSideFor, yesPriceFor, pairTypeFor, RestingOrder, TakerIntent } from "../matching";
import { settle, SettlementPosition } from "../settlement";
import { feeOf, feeReserve, UNIT } from "../types";

let pass = 0;
let fail = 0;
function check(cond: boolean, msg: string) {
  if (cond) {
    pass++;
    console.log("  ok  -", msg);
  } else {
    fail++;
    console.error("  FAIL-", msg);
  }
}

function resting(
  id: string,
  userId: string,
  outcome: "YES" | "NO",
  side: "BUY" | "SELL",
  price: number,
  remaining: number,
  seq: number
): RestingOrder {
  return {
    id,
    userId,
    outcome,
    side,
    bookSide: bookSideFor(side, outcome),
    yesPrice: yesPriceFor(outcome, price),
    remaining,
    seq,
  };
}

function taker(outcome: "YES" | "NO", side: "BUY" | "SELL", price: number, shares: number): TakerIntent {
  return { outcome, side, bookSide: bookSideFor(side, outcome), yesPrice: yesPriceFor(outcome, price), shares };
}

console.log("Book side mapping");
{
  check(bookSideFor("BUY", "YES") === "BID", "BUY YES rests as YES bid");
  check(bookSideFor("SELL", "NO") === "BID", "SELL NO rests as YES bid");
  check(bookSideFor("SELL", "YES") === "ASK", "SELL YES rests as YES ask");
  check(bookSideFor("BUY", "NO") === "ASK", "BUY NO rests as YES ask");
  check(yesPriceFor("NO", 35) === 65, "BUY NO @35 is YES-ask @65");
}

console.log("Matching: price-time priority");
{
  const book = [
    resting("a1", "u2", "YES", "SELL", 45, 30, 1),
    resting("a2", "u3", "YES", "SELL", 40, 30, 2),
    resting("a3", "u4", "YES", "SELL", 40, 30, 3),
  ];
  const r = matchYesBook(taker("YES", "BUY", 99, 75), book);
  check(r.fills[0].maker.id === "a2", "cheapest ask first");
  check(r.fills[1].maker.id === "a3", "time priority at equal price");
  check(r.fills[2].maker.id === "a1" && r.fills[2].shares === 15, "partial fill of next level");
  check(r.remaining === 0, "taker fully filled");
  check(r.fills.every((f) => f.pairType === "TRANSFER"), "same-outcome opposite-side is TRANSFER");
  check(r.fills[0].yesPrice === 40, "execution at maker price");
}

console.log("Matching: protection bound and partial fills");
{
  const book = [resting("a1", "u2", "YES", "SELL", 70, 100, 1)];
  const r = matchYesBook(taker("YES", "BUY", 50, 10), book);
  check(r.fills.length === 0 && r.remaining === 10, "no cross above bound");
  const r2 = matchYesBook(taker("YES", "BUY", 80, 40), book);
  check(r2.fills[0].shares === 40 && r2.remaining === 0, "partial maker consumption");
}

console.log("Matching: opposing outcomes");
{
  const mint = matchYesBook(taker("YES", "BUY", 60, 10), [resting("n1", "u2", "NO", "BUY", 40, 10, 1)]);
  check(mint.fills.length === 1 && mint.fills[0].pairType === "MINT", "YES buy vs NO buy mints a pair");
  check(mint.fills[0].yesPrice === 60, "mint executes at YES price 60 => NO pays 40");

  const burn2 = matchYesBook(taker("NO", "SELL", 30, 10), [resting("y1", "u2", "YES", "SELL", 60, 10, 1)]);
  check(burn2.fills.length === 1 && burn2.fills[0].pairType === "BURN", "NO sell vs YES sell burns a pair");

  let threw = false;
  try {
    pairTypeFor({ outcome: "YES", side: "BUY" }, { outcome: "NO", side: "SELL" });
  } catch {
    threw = true;
  }
  check(threw, "invalid crossing combination is rejected");
}

console.log("Fees (integer)");
{
  check(feeOf(6000, 100) === 60, "1% of 6000 units = 60");
  check(feeOf(6001, 100) === 60, "floor rounding on fee");
  check(feeReserve(6001, 100) === 61, "ceiling reserve covers fee");
}

console.log("Settlement");
{
  const positions: SettlementPosition[] = [
    { userId: "u1", outcome: "YES", shares: 10, costUnits: 400 },
    { userId: "u2", outcome: "NO", shares: 10, costUnits: 550 },
  ];
  const yes = settle(positions, "YES");
  check(yes[0].payoutUnits === 10 * UNIT && yes[0].realizedUnits === 600, "YES winner: payout 1000, P/L +600");
  check(yes[1].payoutUnits === 0 && yes[1].realizedUnits === -550, "NO loser: payout 0, P/L -550");
  const cancelled = settle(positions, "CANCELLED");
  check(cancelled.every((e) => e.payoutUnits === 50 * e.shares), "cancellation pays 50 units per share (50/50 split)");
  const totalMinted = yes.reduce((s, e) => s + e.payoutUnits, 0);
  check(totalMinted === 10 * UNIT, "payouts never exceed winning shares x 100");
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
