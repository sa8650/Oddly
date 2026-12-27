import { readFileSync } from "node:fs";
import { createLocalD1 } from "./d1-shim";
import { placeOrder, cancelOrder, listMyPositions } from "../trading";
import { resolveMarket, settleMarketStep } from "../markets";
import { adminAdjust } from "../wallet";
import type { Env } from "../env";

let pass = 0;
let fail = 0;
function check(cond: boolean, msg: string, extra?: unknown) {
  if (cond) {
    pass++;
    console.log("  ok  -", msg);
  } else {
    fail++;
    console.error("  FAIL-", msg, extra === undefined ? "" : JSON.stringify(extra));
  }
}

const { db, raw } = createLocalD1();
raw.exec(readFileSync("migrations/0001_init.sql", "utf8"));
raw.exec(readFileSync("migrations/0002_seed_defaults.sql", "utf8"));
const env = { DB: db, R2: {} as any, SESSION_SECRET: "test-secret-value-test", PAYMENT_OPERATIONS_ENABLED: "false" } as unknown as Env;

const t0 = Date.now();
function mkUser(id: string, pid: string) {
  raw.prepare("INSERT INTO users (id, public_id, email, password_hash, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(id, pid, `${id}@test.local`, t0, t0, t0);
  raw.prepare("INSERT INTO balances (user_id, available_units, reserved_units, updated_at) VALUES (?, 0, 0, ?)").run(id, t0);
  return {
    id,
    public_id: pid,
    email: `${id}@test.local`,
    username: id,
    display_name: null,
    bio: null,
    avatar_media_id: null,
    is_public_profile: 1,
    show_positions: 1,
    notify_email: 0,
    status: "active",
    trading_restricted: 0,
    transfers_restricted: 0,
    promo_eligible: 1,
    transfer_limit_units: null,
    email_verified_at: t0,
    created_at: t0,
  } as any;
}

async function fund(userId: string, credits: number, key: string) {
  const admin = { role: "superadmin", permissions: new Set(["*"]) } as any;
  const actor = { id: "system" } as any;
  const res = await adminAdjust(env, admin, actor, userId, { amountCredits: credits, reason: "Test funding for engine", idempotencyKey: key }, "test");
  if (res.status !== 200) throw new Error("fund failed " + (await res.text()));
}

function bal(userId: string) {
  return raw.prepare("SELECT available_units AS a, reserved_units AS r FROM balances WHERE user_id = ?").get(userId) as { a: number; r: number };
}
function pos(userId: string, outcome: string) {
  return raw.prepare("SELECT shares, reserved_shares, cost_units, realized_units FROM positions WHERE user_id = ? AND outcome = ?").get(userId, outcome) as any;
}
let n = 0;
async function order(user: any, body: Record<string, unknown>) {
  n++;
  try {
    const res = await placeOrder(env, user, "m1", { idempotencyKey: `test-key-${n}-${user.id}`, kind: "LIMIT", ...body });
    const json = (await res.json()) as any;
    return { status: res.status, body: json };
  } catch (e: any) {
    return { status: e.status ?? 500, body: { error: { code: e.code, message: e.message } } };
  }
}

raw.prepare(
  "INSERT INTO markets (id, slug, question, description, category_id, status, resolution_criteria, resolution_source, closes_at, created_by, created_at, updated_at) VALUES ('m1', 'test-market', 'Will the engine settle correctly?', '', 3, 'OPEN', 'criteria text here', 'source', ?, 'system', ?, ?)"
).run(t0 + 86400e3 * 30, t0, t0);

const alice = mkUser("alice", "10000001");
const bob = mkUser("bob", "10000002");
const carol = mkUser("carol", "10000003");
const dave = mkUser("dave", "10000004");

console.log("Funding and ledger");
await fund("alice", 1000, "fund-alice-0001");
await fund("bob", 1000, "fund-bob-00001");
await fund("carol", 1000, "fund-carol-001");
check(bal("alice").a === 100000, "alice credited 1000 credits = 100000 units");

console.log("Resting YES bid");
let r = await order(alice, { outcome: "YES", side: "BUY", price: 60, shares: 10 });
check(r.status === 200 && r.body.order.status === "OPEN", "alice BUY YES 60x10 rests", r.body);
check(bal("alice").r === 600 && bal("alice").a === 99400, "alice reserve 600 units moved from available", bal("alice"));

console.log("Opposing NO buy mints a pair");
r = await order(bob, { outcome: "NO", side: "BUY", price: 40, shares: 10 });
check(r.body.order.status === "FILLED" && r.body.fills.length === 1, "bob BUY NO 40x10 fills", r.body);
check(r.body.fills[0].pairType === "MINT" && r.body.fills[0].yesPrice === 60, "fill is MINT at YES 60");
check(pos("alice", "YES").shares === 10 && pos("alice", "YES").cost_units === 600, "alice holds 10 YES, cost 600");
check(pos("bob", "NO").shares === 10 && pos("bob", "NO").cost_units === 400, "bob holds 10 NO, cost 400");
check(bal("alice").r === 0, "alice reserve released on full fill");
check(bal("bob").a === 99600, "bob paid exactly 400 units");
const escrow1 = raw.prepare("SELECT available_units FROM balances WHERE user_id='escrow'").get() as any;
check(escrow1.available_units === 1000, "escrow holds 100 units per minted pair (1000)", escrow1);
const hist = raw.prepare("SELECT yes_price, no_price FROM price_history WHERE market_id='m1' ORDER BY id DESC LIMIT 1").get() as any;
check(hist.yes_price === 60 && hist.no_price === 40, "price history records real trade 60/40", hist);

console.log("Idempotent replay");
const again = await placeOrder(env, alice, "m1", { idempotencyKey: "test-key-1-alice", outcome: "YES", side: "BUY", price: 60, shares: 10, kind: "LIMIT" });
const againBody = (await again.json()) as any;
check(againBody.replay === true, "same idempotency key returns original order without duplicating", againBody.replay);

console.log("Transfer match, partial maker consumption");
r = await order(alice, { outcome: "YES", side: "SELL", price: 70, shares: 4 });
check(r.body.order.status === "OPEN", "alice SELL YES 70x4 rests");
check(pos("alice", "YES").reserved_shares === 4, "alice's 4 YES shares are reserved");
r = await order(carol, { outcome: "YES", side: "BUY", price: 70, shares: 4 });
check(r.body.order.status === "FILLED" && r.body.fills[0].pairType === "TRANSFER", "carol BUY YES 70x4 fills as TRANSFER", r.body);
check(pos("alice", "YES").shares === 6 && pos("alice", "YES").cost_units === 360, "alice left with 6 YES, cost basis 360", pos("alice", "YES"));
check(pos("alice", "YES").realized_units === 40, "alice realized 280-240 = +40", pos("alice", "YES"));
check(pos("carol", "YES").shares === 4 && pos("carol", "YES").cost_units === 280, "carol holds 4 YES cost 280");

console.log("Market price protection and self-cross");
r = await order(alice, { outcome: "YES", side: "BUY", price: 99, shares: 1 });
check(r.body.order.status === "OPEN" || r.status === 200, "alice BUY YES 99x1 rests (no ask at 99)");
r = await order(alice, { outcome: "YES", side: "SELL", price: 60, shares: 1 });
check(r.status === 409 && r.body.error.code === "SELF_CROSS", "crossing own resting bid is rejected", r.body);
const aliceOpen = raw.prepare("SELECT id FROM orders WHERE user_id='alice' AND price=99 AND status='OPEN'").get() as any;
await cancelOrder(env, alice, aliceOpen.id);

console.log("Carol rests, Alice sells into it partially");
r = await order(carol, { outcome: "YES", side: "BUY", price: 65, shares: 10 });
check(r.body.order.status === "OPEN" && bal("carol").r === 650, "carol BUY YES 65x10 rests with 650 reserved", bal("carol"));
r = await order(alice, { outcome: "YES", side: "SELL", price: 60, shares: 3 });
check(r.body.order.status === "FILLED" && r.body.fills[0].yesPrice === 65, "alice's sell fills at maker price 65", r.body);
const carolOrder = raw.prepare("SELECT id, status, filled_shares, reserved_units FROM orders WHERE user_id='carol' AND price=65").get() as any;
check(carolOrder.status === "PARTIAL" && carolOrder.filled_shares === 3 && carolOrder.reserved_units === 455, "carol order PARTIAL, 455 still reserved", carolOrder);
check(bal("carol").r === 455, "carol reserve decreased by execution cost only");

console.log("Cancellation releases reserves");
await cancelOrder(env, carol, carolOrder.id);
check(bal("carol").r === 0, "cancel releases the entire remaining reserve");
check(bal("carol").a === 99525, "carol available = 100000 - 280 (4 YES @70) - 195 (3 YES @65) = 99525", bal("carol"));

console.log("Insufficient balance and sell-share checks");
const eve = mkUser("eve", "10000005");
r = await order(eve, { outcome: "YES", side: "BUY", price: 50, shares: 10 });
check(r.status === 409 && r.body.error.code === "INSUFFICIENT_BALANCE", "no balance: buy rejected", r.body);
r = await order(dave, { outcome: "NO", side: "SELL", price: 40, shares: 1 });
check(r.status === 409 && r.body.error.code === "INSUFFICIENT_SHARES", "no shares: sell rejected", r.body);

console.log("Conservation invariant");
const total = raw.prepare("SELECT COALESCE(SUM(available_units + reserved_units),0) AS t FROM balances").get() as any;
const minted = raw.prepare("SELECT COALESCE(SUM(amount_units),0) AS t FROM ledger WHERE type IN ('ADMIN_CREDIT','ADMIN_DEBIT','SIGNUP_REWARD','PROMO_GRANT')").get() as any;
check(total.t === minted.t, "sum of all balances equals credits minted (no money created or destroyed)", { total: total.t, minted: minted.t });
const negative = raw.prepare("SELECT COUNT(*) AS c FROM balances WHERE available_units < 0 OR reserved_units < 0").get() as any;
check(negative.c === 0, "no negative balances");

console.log("Resolution and settlement");
const admin = { role: "superadmin", permissions: new Set(["*"]) } as any;
const actor = { id: "system", public_id: "00000000", status: "system" } as any;
const res1 = await resolveMarket(env, admin, actor, "m1", { outcome: "YES", explanation: "Resolution evidence for test", evidenceUrl: "https://example.com/evidence" }, "test");
check(res1.status === 200, "resolution recorded");
let steps = 0;
let done = false;
while (!done && steps < 20) {
  steps++;
  const s = (await (await settleMarketStep(env, admin, actor, "m1", "test")).json()) as any;
  done = s.complete === true;
}
check(done, "settlement completes in bounded steps", steps);
const winners = raw.prepare("SELECT user_id, SUM(amount_units) AS payout FROM ledger WHERE type='SETTLEMENT_PAYOUT' AND market_id='m1' GROUP BY user_id").all() as any[];
const payoutMap = Object.fromEntries(winners.map((w) => [w.user_id, w.payout]));
check(payoutMap.alice === 300, "alice (3 YES) receives 300", payoutMap);
check(payoutMap.carol === 700, "carol (7 YES) receives 700", payoutMap);
check(payoutMap.bob === undefined, "bob (NO losers) receives nothing");
const escrow2 = raw.prepare("SELECT available_units FROM balances WHERE user_id='escrow'").get() as any;
check(escrow2.available_units === 0, "escrow fully distributed after settlement", escrow2);
const market = raw.prepare("SELECT status FROM markets WHERE id='m1'").get() as any;
check(market.status === "RESOLVED", "market status RESOLVED");
const again2 = await settleMarketStep(env, admin, actor, "m1", "test");
const againJson = (await again2.json()) as any;
check(againJson.alreadySettled === true || againJson.status === "RESOLVED", "duplicate settlement is a no-op");
const winnersAfter = raw.prepare("SELECT COUNT(*) AS c FROM ledger WHERE type='SETTLEMENT_PAYOUT' AND market_id='m1' AND user_id <> 'escrow'").get() as any;
check(winnersAfter.c === 2, "exactly one payout ledger row per winning position (2 user rows, plus matching escrow debits)", winnersAfter);
const positionsAfter = await listMyPositions(env, alice, new URL("http://x/api/me/positions?scope=closed"));
check(positionsAfter.status === 200, "closed positions query works");

const finalTotal = raw.prepare("SELECT COALESCE(SUM(available_units + reserved_units),0) AS t FROM balances").get() as any;
check(finalTotal.t === minted.t, "conservation still holds after settlement", { finalTotal: finalTotal.t, minted: minted.t });
const bobPos = pos("bob", "NO");
check(bobPos.realized_units === -400 && bobPos.shares === 0, "bob realized -400 on losing NO position", bobPos);
void t0;

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
