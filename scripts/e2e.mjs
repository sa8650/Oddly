// End-to-end workflow test over HTTP against a running Oddly server (local harness or Pages dev).
// Usage: BASE=http://localhost:8788 OUTBOX=.local/outbox.log ADMIN_EMAIL=... ADMIN_PASSWORD=... node scripts/e2e.mjs
import { readFileSync, existsSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:8788";
const OUTBOX = process.env.OUTBOX ?? ".local/outbox.log";
const ADMIN = { email: process.env.ADMIN_EMAIL ?? "admin@oddly.test", password: process.env.ADMIN_PASSWORD ?? "Local-Admin-Pass-123!" };
const BOOTSTRAP_SECRET = process.env.ADMIN_BOOTSTRAP_SECRET ?? "local-bootstrap-secret-0123456789";
const RESEND_TEST_KEY = "re_e2e_harness_key_0123456789abcdef";
const RUN = Date.now().toString(36);
const RATE_HEADERS = { "x-forwarded-for": `10.${(Date.now() >> 8) & 255}.${Date.now() & 255}.${Math.floor(Math.random() * 250) + 1}` };
const results = [];
let failures = 0;

function check(cond, msg, detail) {
  results.push({ ok: !!cond, msg });
  if (cond) console.log("  ok  ", msg);
  else {
    failures++;
    console.log("  FAIL", msg, detail !== undefined ? JSON.stringify(detail).slice(0, 400) : "");
  }
}

class Client {
  constructor(name) {
    this.name = name;
    this.cookie = "";
  }
  async req(method, path, body, extraHeaders = {}) {
    const headers = { "x-oddly-request": "1", ...RATE_HEADERS, ...extraHeaders };
    if (this.cookie) headers.cookie = this.cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(BASE + path, { method, headers, body: payload });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) {
      const m = c.match(/^([^=]+)=([^;]*)/);
      if (m) {
        if (c.includes("Max-Age=0") || m[2] === "") this.cookie = "";
        else this.cookie = `${m[1]}=${m[2]}`;
      }
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, body: json };
  }
  get(p) { return this.req("GET", p); }
  post(p, b) { return this.req("POST", p, b ?? {}); }
  patch(p, b) { return this.req("PATCH", p, b ?? {}); }
  del(p) { return this.req("DELETE", p); }
}

function latestCode(email, afterMs) {
  if (!existsSync(OUTBOX)) return null;
  const lines = readFileSync(OUTBOX, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const mine = lines.filter((m) => m.to?.includes(email) && m.at >= afterMs);
  const last = mine[mine.length - 1];
  const code = last?.text?.match(/\b(\d{6})\b/)?.[1];
  return code ?? null;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function register(name, email, password, username) {
  const c = new Client(name);
  const started = Date.now();
  const r = await c.post("/api/auth/register", { email, password, username });
  check(r.status === 201, `${name}: register returns 201`, r);
  await sleep(50);
  const code = latestCode(email, started - 1000);
  const v = await c.post("/api/auth/verify", { email, code });
  check(v.status === 200 && v.body?.ok, `${name}: email OTP verifies`, v);
  const l = await c.post("/api/auth/login", { email, password });
  check(l.status === 200, `${name}: login after verify`, l);
  return c;
}

async function me(c) {
  const r = await c.get("/api/me/wallet");
  return r.body.wallet;
}

console.log("== Setup");
const admin = new Client("admin");
{
  const b = await admin.req("POST", "/api/setup/bootstrap-admin", ADMIN, { "x-admin-bootstrap-secret": BOOTSTRAP_SECRET });
  check(b.status === 201 || b.status === 404, "bootstrap superadmin with ADMIN_BOOTSTRAP_SECRET (404 once one exists)", b);
  const r = await admin.post("/api/auth/login", ADMIN);
  check(r.status === 200, "admin login", r);
  const k = await admin.req("PUT", "/api/admin/email-config/api-key", { apiKey: RESEND_TEST_KEY });
  check(k.status === 200 && !JSON.stringify(k.body).includes(RESEND_TEST_KEY), "email: API key saved through the admin console API (not echoed)", k);
  const snd = await admin.req("PUT", "/api/admin/email-config/sender", { senderAddress: "Oddly <local@oddly.test>" });
  check(snd.status === 200, "email: sender address saved", snd);
}
const RUN_ID = RUN.slice(-4);
const alice = await register("alice", `alice+${RUN}@test.local`, "alice-password-1", `alice${RUN_ID}`);
const bob = await register("bob", `bob+${RUN}@test.local`, "bob-password-12", `bob${RUN_ID}`);
const carol = await register("carol", `carol+${RUN}@test.local`, "carol-password-1", `carol${RUN_ID}`);

const aliceWallet0 = await me(alice);
check(aliceWallet0.availableUnits === 100000, "signup reward credited: 1000 Credits = 100000 units", aliceWallet0);

console.log("\n== Market lifecycle (admin)");
async function newMarket(question) {
  const closesAt = Date.now() + 20 * 86400e3;
  const r = await admin.post("/api/admin/markets", {
    question, description: "E2E test market.", resolutionCriteria: "Resolves per the e2e script outcome.",
    resolutionSource: "E2E harness", closesAt, categorySlug: "sports", submit: true,
  });
  check(r.status === 200 || r.status === 201, `market created: ${question.slice(0, 40)}`, r);
  const id = r.body.market.id;
  const a = await admin.post(`/api/admin/markets/${id}/transition`, { action: "APPROVE", reason: "E2E approval" });
  check(a.status === 200, "market approved and opened", a);
  return { id, slug: r.body.market.slug };
}
const m1 = await newMarket(`E2E settles YES ${RUN}? yes test market`);
const m2 = await newMarket(`E2E cancelled ${RUN}? cancel test market`);

console.log("\n== Trading (mint pairs)");
const idem = (s) => `e2e-${RUN}-${s}`;
let r = await alice.post(`/api/markets/${m1.id}/orders`, { outcome: "YES", side: "BUY", kind: "LIMIT", price: 60, shares: 10, idempotencyKey: idem("a1") });
check(r.status === 200 && r.body.order.status === "OPEN", "alice BUY YES 60x10 rests", r.body);
r = await bob.post(`/api/markets/${m1.id}/orders`, { outcome: "NO", side: "BUY", kind: "LIMIT", price: 40, shares: 10, idempotencyKey: idem("b1") });
check(r.body.order?.status === "FILLED" && r.body.fills?.[0]?.pairType === "MINT", "bob BUY NO 40x10 fills as MINT", r.body);
check((await me(alice)).availableUnits === 99400, "alice available 99400 after reserve+fill", await me(alice));
check((await me(bob)).availableUnits === 99600, "bob paid 400", await me(bob));

r = await alice.post(`/api/markets/${m2.id}/orders`, { outcome: "YES", side: "BUY", kind: "LIMIT", price: 50, shares: 4, idempotencyKey: idem("a2") });
r = await bob.post(`/api/markets/${m2.id}/orders`, { outcome: "NO", side: "BUY", kind: "LIMIT", price: 50, shares: 4, idempotencyKey: idem("b2") });
check(r.body.order?.status === "FILLED", "second market minted 4 pairs", r.body);

console.log("\n== Comments, likes, reports, moderation");
r = await carol.post(`/api/markets/${m1.id}/comments`, { body: "Going YES because the data says so." });
check(r.status === 201 && r.body.comment?.id, "carol posts a comment", r);
const commentId = r.body.comment.id;
r = await alice.post(`/api/comments/${commentId}/like`, {});
check(r.body.liked === true, "alice likes carol's comment", r.body);
r = await alice.post(`/api/comments/${commentId}/like`, {});
check(r.body.liked === false, "second like toggles it off", r.body);
r = await alice.post(`/api/comments/${commentId}/like`, {});
let list = await bob.get(`/api/markets/${m1.id}/comments?sort=new`);
const cmt = list.body.comments.find((c) => c.id === commentId);
check(cmt && cmt.likeCount === 1 && cmt.liked === false, "comment like count is 1 for bob's view", cmt);
r = await bob.post(`/api/comments/${commentId}/report`, { reason: "This looks like spam content." });
check(r.status === 201, "bob reports the comment", r);
const reports = await admin.get("/api/admin/reports");
const rep = reports.body.reports?.find((x) => x.comment_id === commentId);
check(!!rep, "report appears in the admin queue", reports.body);
r = await carol.post(`/api/markets/${m1.id}/comments`, { body: "A second comment that carol edits." });
const editId = r.body.comment.id;
r = await carol.patch(`/api/comments/${editId}`, { body: "Edited comment body." });
check(r.status === 200 && r.body?.ok, "author can edit own visible comment", r);
r = await admin.post(`/api/admin/comments/${commentId}/moderate`, { action: "HIDE", reason: "Hidden after report review" });
check(r.status === 200, "admin hides the reported comment", r);
list = await bob.get(`/api/markets/${m1.id}/comments?sort=new`);
check(!list.body.comments.some((c) => c.id === commentId), "hidden comment is removed from regular users' view", list.body.comments.length);
list = await admin.get(`/api/markets/${m1.id}/comments?sort=new`);
const hiddenForAdmin = list.body.comments.find((c) => c.id === commentId);
check(hiddenForAdmin?.hidden === true, "moderators still see the hidden comment, flagged", hiddenForAdmin);
r = await carol.patch(`/api/comments/${commentId}`, { body: "try to edit hidden" });
check(r.status === 404, "author cannot edit a hidden comment", r.status);

console.log("\n== Settlement (YES wins) over HTTP");
r = await admin.post(`/api/admin/markets/${m1.id}/resolve`, { outcome: "YES", explanation: "E2E resolution: the YES condition was met.", evidenceUrl: "https://example.com/e2e" });
check(r.status === 200, "admin records YES resolution", r);
let steps = 0, complete = false;
while (!complete && steps < 20) {
  steps++;
  const s = await admin.post(`/api/admin/markets/${m1.id}/settle`, {});
  complete = s.body?.complete === true;
  if (s.status >= 400) { check(false, "settlement step returns ok", s); break; }
}
check(complete, `settlement completes in ${steps} step(s)`);
const aliceAfter = await me(alice), bobAfter = await me(bob);
// Alice spent 600 (market 1) + 200 (market 2) = 800, so 99200 before payout; 10 winning YES pay 1000.
check(aliceAfter.availableUnits === 100000 - 800 + 1000, "alice paid 1000 units for 10 winning YES shares", aliceAfter);
// Bob spent 400 (market 1) + 200 (market 2) and receives nothing on market 1.
check(bobAfter.availableUnits === 100000 - 600, "bob (losing NO on market 1) receives nothing", bobAfter);
const again = await admin.post(`/api/admin/markets/${m1.id}/settle`, {});
check(again.body?.alreadySettled === true || again.body?.complete === true, "repeat settlement is a no-op", again.body);
const aliceAfter2 = await me(alice);
check(aliceAfter2.availableUnits === aliceAfter.availableUnits, "repeat settlement pays nothing twice", aliceAfter2);

console.log("\n== Settlement (CANCELLED refunds at 50 units per share)");
r = await admin.post(`/api/admin/markets/${m2.id}/resolve`, { outcome: "CANCELLED", explanation: "E2E cancellation: the question was withdrawn.", evidenceUrl: "https://example.com/withdrawn" });
check(r.status === 200, "admin records CANCELLED", r);
for (let i = 0; i < 20; i++) {
  const s = await admin.post(`/api/admin/markets/${m2.id}/settle`, {});
  if (s.body?.complete) break;
}
check((await me(alice)).availableUnits === aliceAfter.availableUnits + 4 * 50, "alice refunded 4 x 50 units on cancelled market", await me(alice));
check((await me(bob)).availableUnits === bobAfter.availableUnits + 4 * 50, "bob refunded 4 x 50 units on cancelled market", await me(bob));

console.log("\n== Disputes");
r = await alice.post(`/api/markets/${m1.id}/dispute`, { reason: "The evidence link does not support the outcome." });
check(r.status === 200 || r.status === 201, "alice files a dispute on resolved market", r);
const disputes = await admin.get("/api/admin/disputes");
const d = disputes.body.disputes?.find((x) => x.market_id === m1.id);
check(!!d, "dispute appears in admin queue", disputes.body);
r = await admin.post(`/api/admin/disputes/${d.id}`, { decision: "DISMISSED", note: "Evidence reviewed; outcome stands." });
check(r.status === 200, "admin dismisses dispute with note", r);

console.log("\n== Transfers (disabled, then enabled by admin)");
const bobProfile = await bob.get("/api/account/profile");
const bobPid = bobProfile.body.profile.publicId;
const carolBefore = await me(carol);
r = await carol.post("/api/me/transfers", { recipientPublicId: bobPid, amountCredits: 5, idempotencyKey: idem("t1") });
check(r.status === 403 && r.body.error?.code === "TRANSFERS_DISABLED", "transfers are off by default", r);
r = await admin.patch("/api/admin/settings", { transfers_enabled: true });
check(r.status === 200, "admin enables transfers in settings", r);
const bobBeforeT = await me(bob);
r = await carol.post("/api/me/transfers", { recipientPublicId: bobPid, amountCredits: 5, memo: "e2e", idempotencyKey: idem("t2") });
check(r.status === 201 && r.body.receipt?.code, "carol sends 5 Credits to bob", r);
const receipt = r.body.receipt;
check((await me(bob)).availableUnits === bobBeforeT.availableUnits + 500, "bob credited exactly 500 units", await me(bob));
check((await me(carol)).availableUnits === carolBefore.availableUnits - 500, "carol debited exactly 500 units", await me(carol));
r = await carol.post("/api/me/transfers", { recipientPublicId: bobPid, amountCredits: 5, memo: "e2e", idempotencyKey: idem("t2") });
check(r.body.replay === true, "replayed transfer key does not double-send", r.body);
check((await me(carol)).availableUnits === carolBefore.availableUnits - 500, "replay did not debit again", await me(carol));
r = await carol.get("/api/me/transfers");
check(r.body.transfers?.some((t) => t.receiptCode === receipt.code && t.direction === "OUT"), "sender sees the transfer receipt", r.body);
r = await bob.get("/api/me/transfers");
check(r.body.transfers?.some((t) => t.receiptCode === receipt.code && t.direction === "IN"), "recipient sees the transfer receipt", r.body);
r = await carol.post("/api/me/transfers", { recipientPublicId: "99999999", amountCredits: 1, idempotencyKey: idem("t3") });
check(r.status >= 400, "transfer to an unknown User ID is rejected", r.status);

console.log("\n== Notifications");
r = await alice.get("/api/notifications");
check(r.status === 200 && Array.isArray(r.body.notifications), "alice lists notifications", r.status);
check(r.body.notifications.some((n) => /resolved|approved|Market/i.test(n.title)), "alice has a market notification", r.body.notifications.map((n) => n.title));
const unread0 = r.body.unread;
r = await alice.post("/api/notifications/read", { all: true });
check(r.status === 200, "mark all read", r);
r = await alice.get("/api/notifications");
check(r.body.unread === 0 && unread0 > 0, `unread count went ${unread0} -> 0`, r.body.unread);

console.log("\n== Password reset (OTP) and login history");
const dave = await register("dave", `dave+${RUN}@test.local`, "dave-old-pass-1", `dave${RUN_ID}`);
const forgotAt = Date.now();
r = await new Client("anon").post("/api/auth/forgot", { email: `dave+${RUN}@test.local` });
check(r.status === 202 || r.status === 200, "forgot password accepted", r);
await sleep(50);
const resetCode = latestCode(`dave+${RUN}@test.local`, forgotAt - 500);
check(!!resetCode, "reset code delivered to outbox", resetCode);
r = await new Client("anon").post("/api/auth/reset", { email: `dave+${RUN}@test.local`, code: resetCode, password: "dave-new-pass-2" });
check(r.status === 200, "reset with OTP succeeds", r);
r = await new Client("anon").post("/api/auth/login", { email: `dave+${RUN}@test.local`, password: "dave-old-pass-1" });
check(r.status >= 400, "old password no longer works", r.status);
const dave2 = new Client("dave2");
r = await dave2.post("/api/auth/login", { email: `dave+${RUN}@test.local`, password: "dave-new-pass-2" });
check(r.status === 200, "new password works", r);
r = await dave2.get("/api/account/logins");
check(r.body.events?.length >= 2, "login history records attempts", r.body.events?.length);

console.log("\n== Account deletion");
r = await dave2.post("/api/account/delete", { password: "dave-new-pass-2" });
check(r.status === 409 && r.body.error?.code === "ACCOUNT_HAS_BALANCE", "deletion is refused while credits remain", r);
const daveBal = await me(dave2);
r = await dave2.post("/api/me/transfers", { recipientPublicId: (await carol.get("/api/account/profile")).body.profile.publicId, amountCredits: Math.floor(daveBal.availableUnits / 100), idempotencyKey: idem("dave-drain") });
check(r.status === 201, "dave transfers remaining credits out", r);
r = await dave2.post("/api/account/delete", { password: "dave-new-pass-2" });
check(r.status === 200, "dave deletes the account once empty", r);
r = await new Client("anon").post("/api/auth/login", { email: `dave+${RUN}@test.local`, password: "dave-new-pass-2" });
check(r.status >= 400, "deleted account cannot log in", r.status);

console.log("\n== Sessions and logout");
{
  const s1 = new Client("sess1");
  const s2 = new Client("sess2");
  await s1.post("/api/auth/login", { email: `carol+${RUN}@test.local`, password: "carol-password-1" });
  await s2.post("/api/auth/login", { email: `carol+${RUN}@test.local`, password: "carol-password-1" });
  const l2 = await s2.get("/api/account/sessions");
  const s2Id = l2.body.sessions?.find((x) => x.current)?.id;
  check(!!s2Id, "second client identifies its own session as current", l2.body);
  const l1 = await s1.get("/api/account/sessions");
  const s1Current = l1.body.sessions?.find((x) => x.current)?.id;
  check(!!s1Current && s1Current !== s2Id, "first client sees its own session as current, distinct from the second", l1.body);
  check(!JSON.stringify(l1.body).includes("fullId"), "session list does not expose full session identifiers", null);
  r = await s1.del(`/api/account/sessions/${s2Id}`);
  check(r.status === 200, "carol revokes the second client's session by its listed id", r);
  r = await s2.get("/api/auth/me");
  check(r.status === 401 && r.body?.error?.code === "SESSION_INVALID", "revoked session is explicitly invalid (me returns 401 SESSION_INVALID)", r.body);
  r = await s1.get("/api/auth/me");
  check(r.status === 200 && r.body.user?.publicId, "current session still signed in after revoking the other", r.body);
  r = await s1.post("/api/auth/logout", {});
  check(r.status === 200, "logout succeeds", r);
  r = await s1.get("/api/auth/me");
  check(r.status === 200 && r.body.user === null, "logged-out session is no longer signed in", r.body);
}

console.log("\n== Media (R2 stand-in in harness)");
{
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  const fd = new FormData();
  fd.append("kind", "avatar");
  fd.append("file", new Blob([png], { type: "image/png" }), "a.png");
  r = await alice.req("POST", "/api/media", fd);
  check(r.status === 201 && r.body.media?.id, "alice uploads a valid PNG avatar", r);
  const mediaId = r.body.media?.id;
  if (mediaId) {
    const got = await new Client("anon").req("GET", `/api/media/${mediaId}`);
    check(got.status === 200, "public avatar is retrievable without login", got.status);
  }
  const fake = new FormData();
  fake.append("kind", "avatar");
  fake.append("file", new Blob([Buffer.from("<html>not an image</html>")], { type: "image/png" }), "x.png");
  r = await alice.req("POST", "/api/media", fake);
  check(r.status === 415 && r.body.error?.code === "UNSUPPORTED_MEDIA", "a text file renamed .png is rejected by byte sniffing", r);
  const big = new FormData();
  big.append("kind", "avatar");
  big.append("file", new Blob([Buffer.concat([png, Buffer.alloc(3 * 1024 * 1024)])], { type: "image/png" }), "big.png");
  r = await alice.req("POST", "/api/media", big);
  check(r.status === 413, "an avatar over 2 MB is rejected", r.status);
  const adminOnly = new FormData();
  adminOnly.append("kind", "market_image");
  adminOnly.append("file", new Blob([png], { type: "image/png" }), "m.png");
  r = await alice.req("POST", "/api/media", adminOnly);
  check(r.status === 403, "a regular user cannot upload market images", r.status);
  const ev = new FormData();
  ev.append("kind", "payment_evidence");
  ev.append("file", new Blob([png], { type: "image/png" }), "e.png");
  r = await alice.req("POST", "/api/media", ev);
  check(r.status === 423, "payment evidence upload is locked while payments are disabled", r.status);
}

console.log("\n== Payments are locked (PAYMENT_OPERATIONS_ENABLED=false)");
r = await alice.get("/api/payments/status");
check(r.body.enabled === false, "payments status reports disabled", r.body);
r = await alice.post("/api/payments/funding", { methodId: "x", amountCredits: 10, idempotencyKey: idem("f1") });
check(r.status === 423 && r.body.error?.code === "PAYMENTS_LOCKED", "funding request is refused while locked", r);
r = await alice.post("/api/payments/withdrawals", { amountCredits: 10, idempotencyKey: idem("w1"), payoutDetails: {} });
check(r.status === 423 && r.body.error?.code === "PAYMENTS_LOCKED", "withdrawal request is refused while locked", r);
r = await admin.get("/api/admin/funding");
check(r.status === 423, "admin funding queue is locked", r.status);
r = await admin.get("/api/admin/withdrawals");
check(r.status === 423, "admin withdrawal queue is locked", r.status);
r = await admin.patch("/api/admin/settings", { payment_operations_enabled: true });
check(r.status >= 400, "admin cannot enable payments through settings", r.status);

if (process.env.DB && existsSync(process.env.DB)) {
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(process.env.DB, { readOnly: true });
  const bal = d.prepare("SELECT COALESCE(SUM(available_units + reserved_units),0) AS t FROM balances").get().t;
  const minted = d.prepare("SELECT COALESCE(SUM(amount_units),0) AS t FROM ledger WHERE type IN ('ADMIN_CREDIT','SIGNUP_REWARD','PROMO_GRANT')").get().t;
  const neg = d.prepare("SELECT COUNT(*) AS c FROM balances WHERE available_units < 0 OR reserved_units < 0").get().c;
  const dup = d.prepare("SELECT COUNT(*) AS c FROM (SELECT market_id, user_id, type, COUNT(*) n FROM ledger WHERE type IN ('SETTLEMENT_PAYOUT','SETTLEMENT_REFUND') AND user_id <> 'escrow' GROUP BY market_id, user_id, type HAVING n > 1)").get().c;
  const dupKeys = d.prepare("SELECT COUNT(*) AS c FROM (SELECT idempotency_key FROM ledger GROUP BY idempotency_key HAVING COUNT(*) > 1)").get().c;
  const settledRows = d.prepare("SELECT COUNT(*) AS c FROM ledger WHERE type IN ('SETTLEMENT_PAYOUT','SETTLEMENT_REFUND')").get().c;
  check(settledRows > 0, "settlement produced ledger rows to check", settledRows);
  check(dupKeys === 0, "every ledger idempotency key is unique");
  check(dup === 0, "no duplicate settlement payouts or refunds per user and market");
}

console.log(`\n${results.length - failures} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
