import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFileD1, createMemoryR2 } from "./d1-file";
import { applyMigrations } from "../../scripts/migrate-local";
import { handleApi } from "../api";
import type { Env } from "../env";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const MIG = path.join(ROOT, "migrations");
const SESSION_SECRET = "test-session-secret-value-0123456789abcdef";
const BOOT_SECRET = "bootstrap-test-secret-0123456789abcdefgh";
const ADMIN_PW = "Owner-Pass-2026!x";
const USER_PW = "User-Pass-2026a";
const RESEND_KEY = "re_test_key_0123456789abcdefABCDEF";
const tmp = mkdtempSync(path.join(os.tmpdir(), "oddly-repair-"));
let dbCount = 0;

type Sent = { to: string[]; subject: string; text: string };
let sent: Sent[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === "string" ? input : input.url;
  if (url === "https://api.resend.com/emails") {
    const body = JSON.parse(String(init?.body ?? "{}"));
    sent.push({ to: body.to, subject: body.subject, text: body.text });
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

function freshEnv(overrides: Partial<Env> = {}, migrate = true): { env: Env; raw: any } {
  const file = path.join(tmp, `db-${++dbCount}.db`);
  const { db, raw } = createFileD1(file);
  if (migrate) applyMigrations(raw, MIG);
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

let ipCounter = 40;
const nextIp = () => `198.51.101.${++ipCounter}`;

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
  return { status: r.status, json: r.json, cookie: sessionCookie(r.setCookie) };
}

async function bootstrapAdmin(env: Env, email = "owner@test.local") {
  const r = await call(env, "POST", "/api/setup/bootstrap-admin", {
    body: { email, password: ADMIN_PW, bootstrapSecret: BOOT_SECRET },
  });
  if (r.status !== 201) throw new Error(`bootstrap failed: ${r.status} ${r.text}`);
  const l = await login(env, email, ADMIN_PW);
  if (!l.cookie) throw new Error("admin login failed");
  return { cookie: l.cookie };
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

async function configureEmail(env: Env, cookie: string) {
  const k = await call(env, "PUT", "/api/admin/email-config/api-key", { cookie, body: { apiKey: RESEND_KEY } });
  if (k.status !== 200) throw new Error(`save key failed ${k.status} ${k.text}`);
  const s = await call(env, "PUT", "/api/admin/email-config/sender", { cookie, body: { senderAddress: "Oddly <noreply@test.local>" } });
  if (s.status !== 200) throw new Error(`save sender failed ${s.status} ${s.text}`);
}

async function main() {
  console.log("== Migration 0004 + setup status");
  {
    const { env, raw } = freshEnv();
    const keys = raw.prepare("SELECT key FROM platform_settings").all().map((r: any) => r.key);
    check(keys.includes("default_theme") && keys.includes("brand_accent_color") && keys.includes("site_logo_url") && keys.includes("site_announcement"), "0004 seeds appearance settings", keys.filter((k: string) => k.includes("theme")));
    const before = await call(env, "GET", "/api/setup/status");
    check(before.status === 200 && before.json.needsSetup === true && before.json.bootstrapConfigured === true, "status before bootstrap: needsSetup", before.json);
    const wrong = await call(env, "POST", "/api/setup/bootstrap-admin", { body: { email: "a@test.local", password: ADMIN_PW, bootstrapSecret: "wrong-secret-value-1234567890" } });
    check(wrong.status === 401 && !wrong.text.includes("wrong-secret-value"), "body bootstrap secret wrong -> 401, secret not echoed", wrong.status);
    const made = await call(env, "POST", "/api/setup/bootstrap-admin", { body: { email: "a@test.local", password: ADMIN_PW, bootstrapSecret: BOOT_SECRET } });
    check(made.status === 201, "bootstrap via body secret (setup page path) -> 201", made.status);
    const after = await call(env, "GET", "/api/setup/status");
    check(after.json.needsSetup === false, "status after bootstrap: needsSetup false", after.json);
    const again = await call(env, "POST", "/api/setup/bootstrap-admin", { body: { email: "b@test.local", password: ADMIN_PW, bootstrapSecret: BOOT_SECRET } });
    check(again.status === 404, "second bootstrap attempt -> 404", again.status);
    const l = await login(env, "a@test.local", ADMIN_PW);
    check(l.status === 200 && !!l.cookie, "bootstrap admin can sign in", l.status);
    const me = await call(env, "GET", "/api/auth/me", { cookie: l.cookie });
    check(me.json.user?.adminRole === "superadmin" && me.json.user?.emailVerified === true, "/me reports superadmin for bootstrap admin", me.json.user);
    const dash = await call(env, "GET", "/api/admin/dashboard", { cookie: l.cookie });
    check(dash.status === 200, "admin dashboard reachable after setup+login", dash.status);
    const anon = await call(env, "GET", "/api/admin/dashboard");
    check(anon.status === 401, "anonymous admin API -> 401", anon.status);
  }

  console.log("== Bootstrap unavailable without secret; concurrent bootstrap");
  {
    const { env } = freshEnv({ ADMIN_BOOTSTRAP_SECRET: undefined });
    const st = await call(env, "GET", "/api/setup/status");
    check(st.json.needsSetup === true && st.json.bootstrapConfigured === false, "status when secret unset guides operator", st.json);
    const r = await call(env, "POST", "/api/setup/bootstrap-admin", { body: { email: "a@test.local", password: ADMIN_PW, bootstrapSecret: "x" } });
    check(r.status === 404, "bootstrap without configured secret -> 404", r.status);

    const race = freshEnv();
    const mk = (email: string) =>
      call(race.env, "POST", "/api/setup/bootstrap-admin", { body: { email, password: ADMIN_PW, bootstrapSecret: BOOT_SECRET } });
    const [r1, r2] = await Promise.all([mk("one@test.local"), mk("two@test.local")]);
    const statuses = [r1.status, r2.status].sort();
    check(JSON.stringify(statuses) === JSON.stringify([201, 404]), "concurrent bootstrap: exactly one succeeds", statuses);
    const supers = race.raw.prepare("SELECT COUNT(*) AS c FROM admin_users WHERE role = 'superadmin' AND disabled_at IS NULL").all()[0];
    const users = race.raw.prepare("SELECT COUNT(*) AS c FROM users WHERE status <> 'system'").all()[0];
    check(supers.c === 1, "exactly one active superadmin after race", supers);
    check(users.c === 1, "losing concurrent bootstrap leaves no orphan account", users);
  }

  console.log("== Health check");
  {
    const ok = freshEnv();
    const h = await call(ok.env, "GET", "/api/health");
    check(h.status === 200 && h.json.ok === true && h.json.db === true, "health reports db ok on migrated database", h.json);
    const bare = freshEnv({}, false);
    const h2 = await call(bare.env, "GET", "/api/health");
    check(h2.status === 503 && h2.json.ok === false, "health reports degraded before migrations", h2.status);
  }

  console.log("== Registration with email verification OFF");
  {
    const { env, raw } = freshEnv();
    raw.prepare("UPDATE platform_settings SET value = 'false' WHERE key = 'email_verification_required'").run();
    sent = [];
    const reg = await call(env, "POST", "/api/auth/register", { body: { email: "off@test.local", password: USER_PW, username: "offuser" } });
    check(reg.status === 201 && reg.json.verified === true, "register OFF -> 201 verified without OTP", reg.json);
    check(sent.length === 0, "register OFF sends no email (Resend not contacted)", sent.length);
    const l = await login(env, "off@test.local", USER_PW);
    check(l.status === 200 && !!l.cookie, "login immediately after OFF registration", l.status);
    const w = await call(env, "GET", "/api/me/wallet", { cookie: l.cookie });
    check(w.status === 200 && w.json.wallet.availableUnits > 0, "gated wallet endpoint works + signup reward paid", w.json.wallet);
    const me = await call(env, "GET", "/api/auth/me", { cookie: l.cookie });
    check(me.json.user?.emailVerified === true, "/me loads after OFF registration (session persists)", me.json.user);
    const dup = await call(env, "POST", "/api/auth/register", { body: { email: "off@test.local", password: USER_PW } });
    check(dup.status === 409 && dup.json.error.field === "email" && dup.json.error.code === "EMAIL_TAKEN", "duplicate verified email -> 409 field=email", dup.json);
  }

  console.log("== Registration validation + rollback when email unavailable");
  {
    const { env, raw } = freshEnv();
    await bootstrapAdmin(env);
    const badEmail = await call(env, "POST", "/api/auth/register", { body: { email: "not-an-email", password: USER_PW } });
    check(badEmail.status === 400 && badEmail.json.error.field === "email", "invalid email -> 400 field=email", badEmail.json);
    const weak = await call(env, "POST", "/api/auth/register", { body: { email: "w@test.local", password: "short" } });
    check(weak.status === 400 && weak.json.error.field === "password", "weak password -> 400 field=password", weak.json);
    // Verification ON (default) and Resend not configured:
    sent = [];
    const reg = await call(env, "POST", "/api/auth/register", { body: { email: "stranded@test.local", password: USER_PW, username: "stranded1" } });
    check(reg.status === 503 && reg.json.error.code === "EMAIL_FAILED", "register ON without email config -> 503 EMAIL_FAILED", reg.json);
    const orphan = raw.prepare("SELECT id FROM users WHERE email = 'stranded@test.local'").all()[0];
    check(!orphan, "failed verification email rolls back the half-created account", orphan);
    const orphanBal = raw.prepare("SELECT user_id FROM balances WHERE user_id NOT IN (SELECT id FROM users)").all();
    check(orphanBal.length === 0, "no orphan balance rows after rollback", orphanBal.length);
    // Configure email, then the same registration succeeds cleanly:
    const l = await login(env, "owner@test.local", ADMIN_PW);
    await configureEmail(env, l.cookie);
    sent = [];
    const reg2 = await call(env, "POST", "/api/auth/register", { body: { email: "stranded@test.local", password: USER_PW, username: "stranded1" } });
    check(reg2.status === 201 && reg2.json.verified === false, "retry after email configured -> 201 needs OTP", reg2.json);
    const code = lastOtp("stranded@test.local");
    check(!!code, "verification code emailed", sent.length);
    const blocked = await login(env, "stranded@test.local", USER_PW);
    check(blocked.status === 403 && blocked.json.error.code === "EMAIL_NOT_VERIFIED", "unverified login blocked while ON", blocked.status);
    const v = await call(env, "POST", "/api/auth/verify", { body: { email: "stranded@test.local", code } });
    check(v.status === 200, "OTP verify succeeds", v.status);
    const l2 = await login(env, "stranded@test.local", USER_PW);
    check(l2.status === 200, "login after verify", l2.status);
    const taken = await call(env, "POST", "/api/auth/register", { body: { email: "other@test.local", password: USER_PW, username: "stranded1" } });
    check(taken.status === 409 && taken.json.error.field === "username", "duplicate username -> 409 field=username", taken.json);
  }

  console.log("== Verification toggle semantics for pre-existing unverified accounts");
  {
    const { env } = freshEnv();
    const { cookie: adminCookie } = await bootstrapAdmin2(env);
    await configureEmail(env, adminCookie);
    sent = [];
    const reg = await call(env, "POST", "/api/auth/register", { body: { email: "pending@test.local", password: USER_PW, username: "pending1" } });
    check(reg.status === 201 && reg.json.verified === false, "setup: unverified account created while ON", reg.json);
    const off = await call(env, "PATCH", "/api/admin/settings", { cookie: adminCookie, body: { email_verification_required: false } });
    check(off.status === 200, "admin turns verification OFF", off.status);
    const audit = await call(env, "GET", "/api/admin/audit?entityType=setting", { cookie: adminCookie });
    const hasAudit = JSON.stringify(audit.json).includes("email_verification_required");
    check(hasAudit, "toggle recorded in audit log", audit.status);
    const l = await login(env, "pending@test.local", USER_PW);
    check(l.status === 200 && !!l.cookie, "pre-existing unverified account can sign in while OFF", l.status);
    const w = await call(env, "GET", "/api/me/wallet", { cookie: l.cookie });
    check(w.status === 200, "gated endpoint allowed while OFF (settings-aware gate)", w.status);
    const on = await call(env, "PATCH", "/api/admin/settings", { cookie: adminCookie, body: { email_verification_required: true } });
    check(on.status === 200, "admin turns verification back ON", on.status);
    const l2 = await login(env, "pending@test.local", USER_PW);
    check(l2.status === 403 && l2.json.error.code === "EMAIL_NOT_VERIFIED", "login blocked again while ON (no silent bypass persisted)", l2.status);
  }

  console.log("== Appearance/branding settings + permissions + public profile + market image");
  {
    const { env, raw } = freshEnv();
    const { cookie: adminCookie } = await bootstrapAdmin2(env);
    const patch = await call(env, "PATCH", "/api/admin/settings", {
      cookie: adminCookie,
      body: { default_theme: "dark", brand_accent_color: "#112233", site_name: "Oddly Markets", site_announcement: "Scheduled maintenance Sunday", site_logo_url: "" },
    });
    check(patch.status === 200, "admin saves appearance/branding", patch.status);
    const pub = await call(env, "GET", "/api/settings/public");
    check(
      pub.json.settings.defaultTheme === "dark" && pub.json.settings.brandAccentColor === "#112233" && pub.json.settings.siteName === "Oddly Markets" && /maintenance/.test(pub.json.settings.announcement),
      "public settings expose branding",
      pub.json.settings
    );
    const badHex = await call(env, "PATCH", "/api/admin/settings", { cookie: adminCookie, body: { brand_accent_color: "blue" } });
    check(badHex.status === 400, "invalid accent color rejected", badHex.status);
    const badTheme = await call(env, "PATCH", "/api/admin/settings", { cookie: adminCookie, body: { default_theme: "neon" } });
    check(badTheme.status === 400, "invalid default theme rejected", badTheme.status);
    const badLogo = await call(env, "PATCH", "/api/admin/settings", { cookie: adminCookie, body: { site_logo_url: "javascript:alert(1)" } });
    check(badLogo.status === 400, "unsafe logo URL rejected", badLogo.status);

    // Regular user cannot change settings
    raw.prepare("UPDATE platform_settings SET value = 'false' WHERE key = 'email_verification_required'").run();
    const reg = await call(env, "POST", "/api/auth/register", { body: { email: "regular@test.local", password: USER_PW, username: "regular1" } });
    check(reg.status === 201, "regular user registers (verification off)", reg.status);
    const ul = await login(env, "regular@test.local", USER_PW);
    const forbidden = await call(env, "PATCH", "/api/admin/settings", { cookie: ul.cookie, body: { email_verification_required: true } });
    check(forbidden.status === 403, "regular user cannot change platform settings", forbidden.status);
    const me = await call(env, "GET", "/api/auth/me", { cookie: ul.cookie });
    const pid = me.json.user.publicId;
    const prof = await call(env, "GET", `/api/users/${pid}`);
    check(prof.status === 200 && prof.json.profile.publicId === pid, "public profile endpoint responds", prof.status);

    // Market image media id honored at creation
    raw
      .prepare("INSERT INTO media_assets (id, owner_user_id, kind, r2_key, mime, size_bytes, visibility, created_at) VALUES (?, ?, 'market_image', 'market_image/x.png', 'image/png', 10, 'public', 1)")
      .run("11111111-2222-3333-4444-555555555555", "system");
    const closesAt = Date.now() + 7 * 86400000;
    const mk = await call(env, "POST", "/api/admin/markets", {
      cookie: adminCookie,
      body: {
        question: "Will the test market resolve yes?",
        description: "details",
        resolutionCriteria: "Resolves yes if the source says so.",
        resolutionSource: "Official source",
        closesAt,
        categorySlug: "general",
        submit: true,
        imageMediaId: "11111111-2222-3333-4444-555555555555",
      },
    });
    check(mk.status === 201, "admin market create with image media id", mk.json);
    const approve = await call(env, "POST", `/api/admin/markets/${mk.json.market.id}/transition`, { cookie: adminCookie, body: { action: "APPROVE", reason: "" } });
    check(approve.status === 200, "market approval works after image creation", approve.json);
    const got = await call(env, "GET", `/api/markets/${mk.json.market.slug}`);
    check(got.json.market?.imageUrl === "/api/media/11111111-2222-3333-4444-555555555555", "market detail exposes uploaded image URL", got.json);
    const badMedia = await call(env, "POST", "/api/admin/markets", {
      cookie: adminCookie,
      body: {
        question: "Will the bogus image market fail?",
        description: "details",
        resolutionCriteria: "Resolves yes if the source says so.",
        resolutionSource: "Official source",
        closesAt,
        categorySlug: "general",
        imageMediaId: "99999999-9999-9999-9999-999999999999",
      },
    });
    check(badMedia.status === 400, "unknown image media id rejected at create", badMedia.status);
  }

  console.log("== Session lifecycle (explicit-invalid vs no session)");
  {
    const { env, raw } = freshEnv();
    const noCookie = await call(env, "GET", "/api/auth/me");
    check(noCookie.status === 200 && noCookie.json.user === null, "/me without cookie -> 200 user:null (anonymous, no error)", noCookie.status);

    const bogus = await call(env, "GET", "/api/auth/me", { cookie: "oddly_session=not-a-real-session-token" });
    check(bogus.status === 401 && bogus.json.error.code === "SESSION_INVALID", "/me with bogus cookie -> 401 SESSION_INVALID (explicit-invalid)", bogus.json);
    check(/Max-Age=0/.test(bogus.setCookie), "invalid-session response clears the cookie server-side", bogus.setCookie);

    const { cookie } = await bootstrapAdmin2(env);
    const reload1 = await call(env, "GET", "/api/auth/me", { cookie });
    check(reload1.status === 200 && reload1.json.user?.adminRole === "superadmin", "valid session survives reload (/me again)", reload1.status);
    const reload2 = await call(env, "GET", "/api/auth/me", { cookie });
    check(reload2.status === 200 && reload2.json.user?.email === "owner@test.local", "second reload still authenticated", reload2.status);

    // Wallet-summary damage must not kill a valid session via /me.
    const uidRow = raw.prepare("SELECT id FROM users WHERE email = 'owner@test.local'").all()[0];
    raw.prepare("DELETE FROM balances WHERE user_id = ?").run(uidRow.id);
    const damagedWallet = await call(env, "GET", "/api/auth/me", { cookie });
    check(damagedWallet.status === 200 && damagedWallet.json.user?.email === "owner@test.local", "/me still 200 with user when wallet row is missing", damagedWallet.status);
    raw.prepare("INSERT INTO balances (user_id, available_units, reserved_units, updated_at) VALUES (?, 0, 0, 1)").run(uidRow.id);

    // Revoked session (e.g. signed out elsewhere / admin revocation) -> explicit invalid.
    raw.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ?").run(Date.now(), uidRow.id);
    const revoked = await call(env, "GET", "/api/auth/me", { cookie });
    check(revoked.status === 401 && revoked.json.error.code === "SESSION_INVALID", "revoked session -> 401 SESSION_INVALID", revoked.status);
    const dashAfterRevoke = await call(env, "GET", "/api/admin/dashboard", { cookie });
    check(dashAfterRevoke.status === 401 && dashAfterRevoke.json.error.code === "UNAUTHENTICATED", "admin API with revoked session -> 401", dashAfterRevoke.status);

    // Expired session -> explicit invalid.
    const l2 = await login(env, "owner@test.local", ADMIN_PW);
    raw.prepare("UPDATE sessions SET expires_at = ? WHERE user_id = ?").run(Date.now() - 1000, uidRow.id);
    const expiredMe = await call(env, "GET", "/api/auth/me", { cookie: l2.cookie });
    check(expiredMe.status === 401 && expiredMe.json.error.code === "SESSION_INVALID", "expired session -> 401 SESSION_INVALID", expiredMe.status);

    // Logout revokes; the old cookie is then explicitly invalid.
    const l3 = await login(env, "owner@test.local", ADMIN_PW);
    const out = await call(env, "POST", "/api/auth/logout", { cookie: l3.cookie, body: {} });
    check(out.status === 200, "logout succeeds with valid session", out.status);
    const afterLogout = await call(env, "GET", "/api/auth/me", { cookie: l3.cookie });
    check(afterLogout.status === 401 && afterLogout.json.error.code === "SESSION_INVALID", "cookie after logout -> 401 SESSION_INVALID", afterLogout.status);

    // Normal user still cannot touch admin APIs (backend authorization unchanged).
    raw.prepare("UPDATE platform_settings SET value = 'false' WHERE key = 'email_verification_required'").run();
    await call(env, "POST", "/api/auth/register", { body: { email: "plain@test.local", password: USER_PW, username: "plainuser" } });
    const ul = await login(env, "plain@test.local", USER_PW);
    const dash = await call(env, "GET", "/api/admin/dashboard", { cookie: ul.cookie });
    check(dash.status === 403, "normal user admin API -> 403 (backend-enforced)", dash.status);
    const settingsPatch = await call(env, "PATCH", "/api/admin/settings", { cookie: ul.cookie, body: { maintenance_mode: true } });
    check(settingsPatch.status === 403, "normal user settings PATCH -> 403", settingsPatch.status);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  rmSync(tmp, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

async function bootstrapAdmin2(env: Env) {
  const r = await call(env, "POST", "/api/setup/bootstrap-admin", {
    body: { email: "owner@test.local", password: ADMIN_PW, bootstrapSecret: BOOT_SECRET },
  });
  if (r.status !== 201) throw new Error(`bootstrap2 failed: ${r.status} ${r.text}`);
  const l = await login(env, "owner@test.local", ADMIN_PW);
  return { cookie: l.cookie };
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
