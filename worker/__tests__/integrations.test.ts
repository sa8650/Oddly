import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFileD1, createMemoryR2 } from "./d1-file";
import { applyMigrations } from "../../scripts/migrate-local";
import { handleApi } from "../api";
import { decryptCredential, encryptCredential, CREDENTIAL_KEY_VERSION } from "../secrets";
import { sendEmail } from "../email";
import type { Env } from "../env";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const MIG = path.join(ROOT, "migrations");
const SESSION_SECRET = "test-session-secret-value-0123456789abcdef";
const BOOT_SECRET = "bootstrap-test-secret-0123456789abcdefgh";
const OWNER_PASSWORD = "Owner-Pass-2026!x";
const RESEND_KEY = "re_test_key_0123456789abcdefABCDEF";
const RESEND_KEY_2 = "re_rotated_key_9876543210zyxwvuTSRQ";
const tmp = mkdtempSync(path.join(os.tmpdir(), "oddly-int-"));
let dbCount = 0;

type Sent = { auth: string; from: string; to: string[]; subject: string; text: string };
let sent: Sent[] = [];
let providerMode: "ok" | "401" | "403" | "network" = "ok";

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === "string" ? input : input.url;
  if (url === "https://api.resend.com/emails") {
    const body = JSON.parse(String(init?.body ?? "{}"));
    sent.push({ auth: String(init?.headers?.authorization ?? init?.headers?.Authorization ?? ""), from: body.from, to: body.to, subject: body.subject, text: body.text });
    if (providerMode === "network") throw new Error("getaddrinfo ENOTFOUND api.resend.com secret-leak-should-not-appear");
    if (providerMode === "401") return new Response("{}", { status: 401 });
    if (providerMode === "403") return new Response("{}", { status: 403 });
    return new Response(JSON.stringify({ id: "test-id" }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(input, init);
}) as typeof fetch;

let passed = 0;
let failed = 0;
function check(cond: unknown, msg: string, detail?: unknown) {
  if (cond) {
    passed++;
    console.log("  ok  ", msg);
  } else {
    failed++;
    console.log("  FAIL", msg, detail !== undefined ? JSON.stringify(detail).slice(0, 300) : "");
  }
}

function freshEnv(overrides: Partial<Env> = {}): { env: Env; raw: any } {
  const file = path.join(tmp, `db-${++dbCount}.db`);
  const { db, raw } = createFileD1(file);
  applyMigrations(raw, MIG);
  const env = {
    DB: db as unknown as D1Database,
    R2: createMemoryR2() as unknown as R2Bucket,
    SESSION_SECRET,
    PAYMENT_OPERATIONS_ENABLED: "false",
    PAYMENT_ENCRYPTION_KEY: "payment-test-key-0123456789abcdef",
    ADMIN_BOOTSTRAP_SECRET: BOOT_SECRET,
    ...overrides,
  } as unknown as Env;
  return { env, raw };
}

let ipCounter = 10;
const nextIp = () => `198.51.100.${++ipCounter}`;

async function call(env: Env, method: string, p: string, opts: { body?: unknown; cookie?: string; headers?: Record<string, string>; ip?: string } = {}) {
  const headers: Record<string, string> = { "cf-connecting-ip": opts.ip ?? nextIp(), ...(opts.headers ?? {}) };
  if (method !== "GET" && !("x-oddly-request" in (opts.headers ?? {}))) headers["x-oddly-request"] = "1";
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await handleApi(new Request(`https://oddly.test${p}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), env);
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, text, setCookie: res.headers.get("set-cookie") ?? "" };
}

function sessionCookie(setCookie: string): string {
  const m = setCookie.match(/oddly_session=([^;]+)/);
  return m ? `oddly_session=${m[1]}` : "";
}

async function login(env: Env, email: string, password: string) {
  const r = await call(env, "POST", "/api/auth/login", { body: { email, password } });
  return { status: r.status, cookie: sessionCookie(r.setCookie) };
}

async function bootstrap(env: Env, email: string, password: string | undefined, ip = nextIp()) {
  return call(env, "POST", "/api/setup/bootstrap-admin", {
    body: password === undefined ? { email } : { email, password },
    headers: { "x-admin-bootstrap-secret": BOOT_SECRET },
    ip,
  });
}

async function adminEnv() {
  const ctx = freshEnv();
  const r = await bootstrap(ctx.env, "owner@test.local", OWNER_PASSWORD);
  if (r.status !== 201) throw new Error(`bootstrap failed in fixture: ${r.status} ${r.text}`);
  const l = await login(ctx.env, "owner@test.local", OWNER_PASSWORD);
  if (!l.cookie) throw new Error("admin login failed in fixture");
  return { ...ctx, cookie: l.cookie };
}

function lastOtp(to: string): string | null {
  for (let i = sent.length - 1; i >= 0; i--) {
    if (sent[i].to.includes(to)) {
      const m = sent[i].text.match(/\b(\d{6})\b/);
      return m ? m[1] : null;
    }
  }
  return null;
}

async function signupVerified(env: Env, email: string, password: string) {
  const reg = await call(env, "POST", "/api/auth/register", { body: { email, password, username: email.split("@")[0].replace(/[^a-z0-9]/g, "").slice(0, 20) || "user" } });
  if (reg.status !== 201) return { ok: false, reg };
  const code = lastOtp(email);
  const v = await call(env, "POST", "/api/auth/verify", { body: { email, code } });
  return { ok: v.status === 200, code, verify: v };
}

const migrationFiles = readdirSync(MIG).filter((f) => f.endsWith(".sql")).sort();

async function main() {
  console.log("== Migrations");
  {
    const { raw } = freshEnv();
    const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r: any) => r.name);
    check(tables.includes("integration_credentials"), "fresh database has integration_credentials");
    const tracked = raw.prepare("SELECT name FROM d1_migrations ORDER BY name").all().map((r: any) => r.name);
    check(JSON.stringify(tracked) === JSON.stringify(migrationFiles), "fresh database records every migration in order", tracked);
    const again = applyMigrations(raw, MIG);
    check(again.length === 0, "re-running migrations applies nothing");
  }
  {
    const file = path.join(tmp, "existing.db");
    const { raw }: { raw: any } = createFileD1(file);
    raw.exec(readFileSync(path.join(MIG, "0001_init.sql"), "utf8"));
    raw.exec(readFileSync(path.join(MIG, "0002_seed_defaults.sql"), "utf8"));
    raw.prepare("INSERT INTO users (id, public_id, email, password_hash, created_at, updated_at) VALUES ('legacy-1','70000001','legacy@test.local','x',1,1)").run();
    const ran = applyMigrations(raw, MIG);
    check(JSON.stringify(ran) === JSON.stringify(migrationFiles.slice(2)), "existing schema upgrades by applying only later migrations", ran);
    const cats = raw.prepare("SELECT COUNT(*) AS c FROM categories").get().c;
    const legacy = raw.prepare("SELECT COUNT(*) AS c FROM users WHERE id = 'legacy-1'").get().c;
    check(cats === 18 && legacy === 1, "existing data and seed rows survive the upgrade", { cats, legacy });
    const cols = raw.prepare("SELECT name FROM pragma_table_info('integration_credentials')").all().map((r: any) => r.name);
    check(cols.includes("ciphertext") && cols.includes("iv") && cols.includes("key_version"), "upgraded database has the encrypted credential columns", cols);
  }
  {
    let commentFree = true;
    for (const f of migrationFiles) {
      const sql = readFileSync(path.join(MIG, f), "utf8");
      if (/--|\/\*|\*\//.test(sql)) commentFree = false;
    }
    check(commentFree, "migration SQL contains no comments");
  }

  console.log("\n== Bootstrap");
  {
    const missing = freshEnv();
    const r1 = await call(missing.env, "POST", "/api/setup/bootstrap-admin", { body: { email: "owner@test.local", password: OWNER_PASSWORD }, ip: "203.0.113.50" });
    check(r1.status === 401 && r1.json?.error?.code === "BAD_CREDENTIALS", "bootstrap rejects a missing secret header", r1.status);
    const wrong = freshEnv();
    const r2 = await call(wrong.env, "POST", "/api/setup/bootstrap-admin", { body: { email: "owner@test.local", password: OWNER_PASSWORD }, headers: { "x-admin-bootstrap-secret": "wrong-secret-value-000000000000000" }, ip: "203.0.113.50" });
    check(r2.status === 401 && !r2.text.includes(BOOT_SECRET) && !r2.text.includes("wrong-secret"), "bootstrap rejects an incorrect secret without echoing it", r2.status);
    const { env } = freshEnv();
    const none = await bootstrap(env, "owner@test.local", OWNER_PASSWORD, "203.0.113.50");
    check(none.status === 201, "bootstrap accepts the correct secret", none.json);
    const admins = env.DB as any;
    const role = await admins.prepare("SELECT role FROM admin_users").first();
    check(role?.role === "superadmin", "first superadmin is created");
    const again = await bootstrap(env, "second@test.local", OWNER_PASSWORD);
    check(again.status === 404, "bootstrap cannot run again once a superadmin exists", again.status);
    const weak = freshEnv();
    const w = await bootstrap(weak.env, "weak@test.local", "weakpassword1");
    check(w.status === 400 && w.json?.error?.code === "VALIDATION", "bootstrap rejects a weak password for a new account", w.json);
    const w2 = await bootstrap(weak.env, "weak@test.local", "Short-1!");
    check(w2.status === 400, "bootstrap rejects a password under 14 characters", w2.status);
    const noSecret = freshEnv({ ADMIN_BOOTSTRAP_SECRET: undefined });
    const off = await bootstrap(noSecret.env, "owner@test.local", OWNER_PASSWORD);
    check(off.status === 404, "bootstrap is unavailable when ADMIN_BOOTSTRAP_SECRET is not configured", off.status);
    const limited = freshEnv();
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await call(limited.env, "POST", "/api/setup/bootstrap-admin", { body: { email: "x@test.local", password: "Whatever-1!aaaa" }, headers: { "x-admin-bootstrap-secret": "guess-" + i }, ip: "203.0.113.99" })).status;
    check(last === 429, "bootstrap attempts from one IP are rate limited", last);
    const bad = await call(env, "POST", "/api/setup/bootstrap-admin", { body: { email: "not-an-email", password: OWNER_PASSWORD }, headers: { "x-admin-bootstrap-secret": BOOT_SECRET }, ip: "203.0.113.50" });
    check(bad.status === 404, "after success the route stays closed for any input", bad.status);
  }
  {
    const { env, raw } = freshEnv();
    raw.prepare("INSERT INTO users (id, public_id, email, password_hash, email_verified_at, created_at, updated_at) VALUES ('owner-id','70000002','owner@test.local',?,NULL,1,1)").run(await (await import("../lib")).hashPassword("Original-Pass-1"));
    raw.prepare("INSERT INTO balances (user_id, available_units, reserved_units, updated_at) VALUES ('owner-id',0,0,1)").run();
    const r = await bootstrap(env, "owner@test.local", "Replacement-Pass-9!");
    check(r.status === 201, "bootstrap promotes an existing account", r.json);
    const keep = await login(env, "owner@test.local", "Original-Pass-1");
    check(!!keep.cookie, "existing account keeps its original password");
    const replaced = await login(env, "owner@test.local", "Replacement-Pass-9!");
    check(!replaced.cookie, "the bootstrap password does not replace the existing one");
    const verified = raw.prepare("SELECT email_verified_at FROM users WHERE id = 'owner-id'").get();
    check(verified.email_verified_at !== null, "existing account email is marked verified");
  }
  {
    const { env, raw } = freshEnv();
    raw.prepare("INSERT INTO users (id, public_id, email, password_hash, status, created_at, updated_at) VALUES ('sus-id','70000003','sus@test.local','x','suspended',1,1)").run();
    const r = await bootstrap(env, "sus@test.local", undefined);
    check(r.status === 409, "a suspended account cannot be promoted", r.status);
  }

  console.log("\n== Email configuration access control");
  const ctx = await adminEnv();
  {
    const anon = await call(ctx.env, "GET", "/api/admin/email-config");
    check(anon.status === 401 || anon.status === 403, "anonymous users cannot read email configuration", anon.status);
    ctx.raw.prepare("INSERT INTO users (id, public_id, email, password_hash, email_verified_at, created_at, updated_at) VALUES ('plain-id','70000011','plain@test.local',?,1,1,1)").run(await (await import("../lib")).hashPassword("Plain-User-1a"));
    ctx.raw.prepare("INSERT INTO balances (user_id, available_units, reserved_units, updated_at) VALUES ('plain-id',0,0,1)").run();
    const pl = await login(ctx.env, "plain@test.local", "Plain-User-1a");
    check(!!pl.cookie, "regular user session exists for the access test", pl.status);
    const g = await call(ctx.env, "GET", "/api/admin/email-config", { cookie: pl.cookie });
    check(g.status === 403, "regular users cannot read email configuration", g.status);
    const p = await call(ctx.env, "PUT", "/api/admin/email-config/api-key", { cookie: pl.cookie, body: { apiKey: RESEND_KEY } });
    check(p.status === 403, "regular users cannot save an API key", p.status);
    const noCsrf = await call(ctx.env, "PUT", "/api/admin/email-config/sender", { cookie: ctx.cookie, body: { senderAddress: "a@test.local" }, headers: { "x-oddly-request": "" } });
    check(noCsrf.status === 403 && noCsrf.json?.error?.code === "CSRF", "email configuration writes require the CSRF header", noCsrf.status);
  }
  {
    const { env: e2, raw } = ctx;
    raw.prepare("INSERT OR IGNORE INTO users (id, public_id, email, password_hash, email_verified_at, status, created_at, updated_at) VALUES ('mod-id','70000009','mod@test.local','x',1,'active',1,1)").run();
    raw.prepare("INSERT OR IGNORE INTO balances (user_id, available_units, reserved_units, updated_at) VALUES ('mod-id',0,0,1)").run();
    raw.prepare("INSERT INTO admin_users (user_id, role, created_by, created_at) VALUES ('mod-id','moderator','test',1)").run();
    const mh = await (await import("../lib")).hashPassword("Mod-Pass-12345");
    raw.prepare("UPDATE users SET password_hash = ? WHERE id = 'mod-id'").run(mh);
    const ml = await login(e2, "mod@test.local", "Mod-Pass-12345");
    const mg = await call(e2, "GET", "/api/admin/email-config", { cookie: ml.cookie });
    check(mg.status === 403, "moderators (without settings permission) cannot read email configuration", mg.status);
    const mp = await call(e2, "PUT", "/api/admin/email-config/api-key", { cookie: ml.cookie, body: { apiKey: RESEND_KEY } });
    check(mp.status === 403, "moderators cannot save an API key", mp.status);
  }

  console.log("\n== Email configuration (superadmin)");
  const { env, raw, cookie } = ctx;
  {
    const status0 = await call(env, "GET", "/api/admin/email-config", { cookie });
    check(status0.status === 200 && status0.json.apiKeyConfigured === false && status0.json.configured === false, "status is 'not configured' before setup", status0.json);
    const bad = await call(env, "PUT", "/api/admin/email-config/api-key", { cookie, body: { apiKey: "not-a-key" } });
    check(bad.status === 400 && !bad.text.includes("not-a-key"), "malformed API key is rejected without echoing it", bad.status);
    const save = await call(env, "PUT", "/api/admin/email-config/api-key", { cookie, body: { apiKey: RESEND_KEY } });
    check(save.status === 200 && !save.text.includes(RESEND_KEY), "API key saved; response does not contain it", save.status);
    const row = raw.prepare("SELECT key_version, ciphertext, iv FROM integration_credentials WHERE provider = 'resend'").get();
    check(!!row && row.key_version === CREDENTIAL_KEY_VERSION, "encrypted record stored with key version", row);
    check(!!row && !row.ciphertext.includes(RESEND_KEY) && !row.ciphertext.includes("re_test"), "D1 ciphertext does not contain the plaintext key");
    check(!!row && row.iv.length === 16, "record uses a 96-bit random IV");
    const first = row;
    await call(env, "PUT", "/api/admin/email-config/api-key", { cookie, body: { apiKey: RESEND_KEY } });
    const second = raw.prepare("SELECT ciphertext, iv FROM integration_credentials WHERE provider = 'resend'").get();
    check(second.iv !== first.iv && second.ciphertext !== first.ciphertext, "each save uses a fresh IV and ciphertext");
    const plainRows = raw.prepare("SELECT key, value FROM platform_settings").all();
    check(!JSON.stringify(plainRows).includes("re_test"), "API key does not appear in platform_settings");
    const roundTrip = await decryptCredential(env, "resend", row);
    check(roundTrip === RESEND_KEY, "stored key decrypts to the saved value (server-side only)");
    const enc = await encryptCredential(env, "resend", "re_probe_key_0123456789abcdef");
    const wrongProvider = await decryptCredential(env, "resend", { key_version: enc.keyVersion, ciphertext: enc.ciphertext, iv: enc.iv }).then(() => "decrypted", () => "rejected");
    check(wrongProvider === "decrypted", "same provider decrypts (control)");
    const tampered = { ...row, ciphertext: row.ciphertext.slice(0, -2) + (row.ciphertext.endsWith("AA") ? "BB" : "AA") };
    const tamperedRes = await decryptCredential(env, "resend", tampered).then(() => "decrypted", (e: any) => e.code);
    check(tamperedRes === "CREDENTIAL_UNREADABLE", "tampered ciphertext is rejected (AES-GCM authentication)", tamperedRes);
    const otherSecret = freshEnv({ SESSION_SECRET: "a-different-session-secret-0123456789abcdef" });
    otherSecret.raw.exec("DELETE FROM d1_migrations; DROP TABLE IF EXISTS d1_migrations;");
    const sameRowElsewhere = await decryptCredential({ ...env, SESSION_SECRET: "a-different-session-secret-0123456789abcdef" } as Env, "resend", row).then(() => "decrypted", (e: any) => e.code);
    check(sameRowElsewhere === "CREDENTIAL_UNREADABLE", "record cannot be decrypted under a different SESSION_SECRET (rotation requires re-entry)", sameRowElsewhere);
  }
  {
    const r = await call(env, "PUT", "/api/admin/email-config/sender", { cookie, body: { senderAddress: "not an address" } });
    check(r.status === 400, "invalid sender address is rejected", r.status);
    const r2 = await call(env, "PUT", "/api/admin/email-config/sender", { cookie, body: { senderAddress: "Oddly <noreply@example.test>" } });
    check(r2.status === 200, "sender address with display name is saved", r2.json);
    const g = await call(env, "GET", "/api/admin/email-config", { cookie });
    check(g.json.senderAddress === "Oddly <noreply@example.test>" && g.json.configured === true, "status reports configured sender", g.json);
    check(!g.text.includes(RESEND_KEY) && !g.text.includes("re_test"), "status response never contains the API key");
    const r3 = await call(env, "PATCH", "/api/admin/settings", { cookie, body: { email_from: "evil@x.test" } });
    check(r3.status === 400, "sender cannot be changed through the generic settings endpoint", r3.status);
  }
  {
    sent = [];
    providerMode = "ok";
    const t = await call(env, "POST", "/api/admin/email-config/test", { cookie });
    check(t.status === 200 && t.json.ok === true, "test email reports success when Resend accepts it", t.json);
    check(sent.length === 1 && sent[0].auth === `Bearer ${RESEND_KEY}`, "test email uses the stored key in the Authorization header", { n: sent.length, auth: sent[0]?.auth?.slice(0, 12) });
    check(sent[0]?.from === "Oddly <noreply@example.test>", "test email uses the configured sender");
    check(sent[0]?.to?.[0] === "owner@test.local", "test email goes to the signed-in administrator");
    const g = await call(env, "GET", "/api/admin/email-config", { cookie });
    check(g.json.lastTest?.ok === true && typeof g.json.lastTest?.at === "number", "last test result and timestamp are stored", g.json.lastTest);
    providerMode = "403";
    const f = await call(env, "POST", "/api/admin/email-config/test", { cookie });
    check(f.json.ok === false && /sender domain/.test(f.json.message), "provider refusal produces a clear failure", f.json);
    providerMode = "network";
    const n = await call(env, "POST", "/api/admin/email-config/test", { cookie });
    check(n.json.ok === false && n.json.code === "PROVIDER_UNREACHABLE" && !n.text.includes("secret-leak") && !n.text.includes("ENOTFOUND"), "network failure message is generic (no provider internals)", n.json);
    providerMode = "ok";
  }
  {
    sent = [];
    const plainEmail = "signup-ok@test.local";
    const s = await signupVerified(env, plainEmail, "Signup-Pass-1a");
    check(s.ok, "signup verification email is sent through the configured provider and the code verifies", s.verify?.json);
    check(sent.some((m) => m.to.includes(plainEmail) && /verification code/.test(m.subject)), "signup verification email subject and recipient are correct");
    sent = [];
    const r = await call(env, "POST", "/api/auth/resend-verification", { body: { email: plainEmail } });
    check(r.status === 200 && sent.length === 0, "resend verification does not send when the account is already verified", r.status);
    const fg = await call(env, "POST", "/api/auth/forgot", { body: { email: plainEmail } });
    check(fg.status === 200 || fg.status === 202, "forgot-password request accepted", fg.status);
    const resetMail = sent.find((m) => m.to.includes(plainEmail) && /reset/.test(m.subject));
    const resetCode = resetMail?.text.match(/\b(\d{6})\b/)?.[1];
    check(!!resetCode, "password reset OTP email is sent through the configured provider");
    const rs = await call(env, "POST", "/api/auth/reset", { body: { email: plainEmail, code: resetCode, password: "Reset-Pass-2b" } });
    check(rs.status === 200, "password reset with the emailed code succeeds", rs.status);
    const li = await login(env, plainEmail, "Reset-Pass-2b");
    check(!!li.cookie, "login works with the reset password");
  }
  {
    sent = [];
    const r = await call(env, "POST", "/api/admin/email-config/sender", { cookie, body: { senderAddress: "x@x.test" } });
    check(r.status === 404 || r.status === 405, "non-existent sender sub-route does not exist (method and path guard)", r.status);
    const clearNoConfirm = await call(env, "POST", "/api/admin/email-config/api-key/clear", { cookie, body: {} });
    check(clearNoConfirm.status === 400 && clearNoConfirm.json.error.code === "CONFIRMATION_REQUIRED", "clearing the key requires explicit confirmation", clearNoConfirm.status);
    const stillThere = await call(env, "GET", "/api/admin/email-config", { cookie });
    check(stillThere.json.apiKeyConfigured === true, "key remains after an unconfirmed clear");
    const clear = await call(env, "POST", "/api/admin/email-config/api-key/clear", { cookie, body: { confirm: "REMOVE" } });
    check(clear.status === 200, "confirmed clear removes the key", clear.status);
    const after = await call(env, "GET", "/api/admin/email-config", { cookie });
    check(after.json.apiKeyConfigured === false && after.json.configured === false, "status reports not configured after clear", after.json);
    const t = await call(env, "POST", "/api/admin/email-config/test", { cookie });
    check(t.json.ok === false && t.json.code === "NOT_CONFIGURED" && /not configured/.test(t.json.message), "test email fails clearly when the key is missing", t.json);
    check(sent.length === 0, "no email is reported as sent when configuration is missing");
    const reg = await call(env, "POST", "/api/auth/register", { body: { email: "nokey@test.local", password: "Nokey-Pass-1a" } });
    check(reg.status === 503 && reg.json.error.code === "EMAIL_FAILED" && /not configured/.test(reg.json.error.message), "signup fails clearly with no provider configuration (no pretend success)", reg.json);
    await call(env, "PUT", "/api/admin/email-config/api-key", { cookie, body: { apiKey: RESEND_KEY_2 } });
    const again = await call(env, "GET", "/api/admin/email-config", { cookie });
    check(again.json.apiKeyConfigured === true, "key can be saved again after removal");
  }
  {
    const rows = ctx.raw.prepare("SELECT action, after_json, before_json FROM audit_logs WHERE action LIKE 'email.%' OR action LIKE 'admin.bootstrap'").all();
    const actions = rows.map((r: any) => r.action);
    check(actions.includes("email.api_key.saved") && actions.includes("email.sender.changed") && actions.includes("email.test") && actions.includes("email.api_key.removed") && actions.includes("admin.bootstrap"), "configuration changes are written to the audit log", actions);
    const dump = JSON.stringify(rows);
    check(!dump.includes(RESEND_KEY) && !dump.includes(RESEND_KEY_2) && !/\bre_[A-Za-z0-9_]{16,}/.test(dump), "audit records contain no API key material");
    check(!dump.includes(OWNER_PASSWORD) && !/\$pbkdf2|password_hash/.test(dump), "audit records contain no passwords or password hashes");
    const all = ctx.raw.prepare("SELECT * FROM platform_settings").all();
    check(!/\bre_[A-Za-z0-9_]{16,}/.test(JSON.stringify(all)), "platform settings contain no API key material");
  }

  {
    const tables = ctx.raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r: any) => r.name);
    const leaks: string[] = [];
    for (const t of tables) {
      const rows = ctx.raw.prepare(`SELECT * FROM "${t}"`).all();
      const dump = JSON.stringify(rows);
      if (dump.includes(RESEND_KEY) || dump.includes(RESEND_KEY_2)) leaks.push(t);
    }
    check(leaks.length === 0, "the plaintext API key appears in no database table", leaks);
    const sentDump = JSON.stringify(sent.map((m) => m.text));
    check(!sentDump.includes(RESEND_KEY), "the API key is never placed in outbound email content");
  }

  console.log("\n== Sending helper");
  {
    const { env: e } = freshEnv();
    const none = await sendEmail(e, "a@test.local", "s", "t");
    check(none.ok === false && none.code === "NOT_CONFIGURED", "sendEmail reports not-configured without calling the provider");
  }

  console.log("\n== Source hygiene");
  {
    const dirs = [path.join(ROOT, "worker"), path.join(ROOT, "src"), path.join(ROOT, "functions"), path.join(ROOT, "scripts")];
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, f.name);
        if (f.isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js)$/.test(f.name) && !p.endsWith("integrations.test.ts")) {
          const s = readFileSync(p, "utf8");
          if (/BOOTSTRAP_ADMIN_(EMAIL|PASSWORD)|RESEND_API_KEY|EMAIL_FROM/.test(s)) offenders.push(p);
        }
      }
    };
    dirs.forEach(walk);
    check(offenders.length === 0, "no code references the removed bootstrap or Resend environment variables", offenders);
  }

  rmSync(tmp, { recursive: true, force: true });
  globalThis.fetch = realFetch;
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("Test run crashed:", e);
  process.exit(1);
});
