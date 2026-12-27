// Real-browser journey test for first-time admin setup + session lifecycle.
// Requires a FRESH harness database (no superadmin yet) serving dist/ on BASE.
// Browser binaries are not a declared dependency; install once with:
//   npm install --no-save playwright-core @sparticuz/chromium
// Run: node scripts/browser-journey.mjs
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:8788";
const DB_FILE = process.env.DB ?? ".local/oddly.db";
const SECRET = process.env.ADMIN_BOOTSTRAP_SECRET ?? "local-bootstrap-secret-0123456789";
const ADMIN_EMAIL = "admin@oddly.test";
const ADMIN_PW = "Browser-Admin-Pass-123!";
const USER_EMAIL = "browseruser@oddly.test";
const USER_PW = "Browser-User-Pass-123!";
const SHOTS = "docs/screenshots";
mkdirSync(SHOTS, { recursive: true });

const results = [];
let failures = 0;
function check(cond, msg, detail) {
  results.push({ ok: !!cond, msg });
  if (cond) console.log("  ok  ", msg);
  else {
    failures++;
    console.log("  FAIL", msg, detail !== undefined ? String(detail).slice(0, 300) : "");
  }
}

const status = await (await fetch(`${BASE}/api/setup/status`)).json();
if (!status.needsSetup) {
  console.error(`Precondition failed: expected needsSetup=true on a fresh database, got ${JSON.stringify(status)}. Wipe .local and restart the harness.`);
  process.exit(2);
}

const { default: sparticuz } = await import("@sparticuz/chromium");
const { chromium: pwChromium } = await import("playwright-core");
const executablePath = await sparticuz.executablePath();
const browser = await pwChromium.launch({ executablePath, args: [...(sparticuz.args ?? []), "--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("Failed to load resource")) pageErrors.push(m.text());
});

const submitBtn = () => page.locator('form button[type="submit"]').first();

// 1. Setup form before any superadmin exists.
await page.goto(`${BASE}/admin/setup`, { waitUntil: "networkidle" });
check(await page.locator("form").count() >= 1, "setup form displayed before bootstrap");
check((await page.locator('input[type="password"]').count()) === 3, "password, confirm and secret fields present");
await page.screenshot({ path: path.join(SHOTS, "browser-admin-setup.png") });

// Client validation: mismatched confirmation.
await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
const pwInputs = page.locator('input[autocomplete="new-password"]');
await pwInputs.nth(0).fill(ADMIN_PW);
await pwInputs.nth(1).fill("Different-Pass-123!");
await page.locator('input[autocomplete="off"]').fill(SECRET);
await submitBtn().click();
await page.waitForTimeout(400);
check((await page.locator("body").innerText()).includes("Passwords do not match"), "mismatched confirmation rejected in UI");

// Correct submission through the real form.
await pwInputs.nth(1).fill(ADMIN_PW);
await submitBtn().click();
await page.waitForURL(/\/login/, { timeout: 10000 });
check(page.url().includes("/login"), "successful setup redirects to /login", page.url());

// 2. Log in as the new superadmin (lands on /admin via ?next=).
await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
await page.locator('input[type="password"]').fill(ADMIN_PW);
await submitBtn().click();
await page.waitForURL(/\/admin/, { timeout: 10000 });
await page.waitForSelector("text=Administration", { timeout: 10000 });
check(true, "admin dashboard opens after login");
check((await page.locator("text=Admin").count()) >= 1, "Admin nav visible for superadmin");
await page.screenshot({ path: path.join(SHOTS, "browser-admin-dashboard.png") });

// 3. Reload keeps the session.
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Administration", { timeout: 10000 });
check(page.url().includes("/admin"), "reload retains admin access (no login bounce)", page.url());

// 4. Transient network failure on /me must NOT clear the valid session.
let abortsLeft = 1;
await page.route(/\/api\/auth\/me(\?|$)/, async (route) => {
  if (abortsLeft > 0) {
    abortsLeft--;
    await route.abort("failed");
  } else {
    await route.continue();
  }
});
await page.reload({ waitUntil: "commit" });
await page.waitForSelector("text=Administration", { timeout: 15000 });
check(page.url().includes("/admin"), "network failure on /me does not clear session or redirect to login", page.url());
await page.unroute(/\/api\/auth\/me(\?|$)/);

// 5. Normal user cannot access admin (UI guard + backend 403), using the real UI.
const offResp = await page.evaluate(async () => {
  const r = await fetch("/api/admin/settings", {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-oddly-request": "1" },
    body: JSON.stringify({ email_verification_required: false }),
  });
  return r.status;
});
check(offResp === 200, "admin turns email verification off via API for the user step", offResp);

// Log out through the UI.
await page.locator("button", { hasText: "Log out" }).click();
await page.waitForURL(`${BASE}/`, { timeout: 10000 });

// Register the normal user through the UI.
await page.goto(`${BASE}/register`, { waitUntil: "networkidle" });
await page.locator('input[type="email"]').fill(USER_EMAIL);
await page.locator('input[autocomplete="username"]').fill("browseruser");
const regPw = page.locator('input[autocomplete="new-password"]');
await regPw.nth(0).fill(USER_PW);
await regPw.nth(1).fill(USER_PW);
await submitBtn().click();
await page.waitForURL(/\/login/, { timeout: 10000 });
check(true, "normal user registers through UI and lands on login");

await page.locator('input[type="email"]').fill(USER_EMAIL);
await page.locator('input[type="password"]').fill(USER_PW);
await submitBtn().click();
await page.waitForURL(`${BASE}/`, { timeout: 10000 });

const apiDash = await page.evaluate(async () => {
  const r = await fetch("/api/admin/dashboard", { headers: { "x-oddly-request": "1" } });
  return r.status;
});
check(apiDash === 403, "backend rejects normal user on admin API (403)", apiDash);

await page.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
await page.waitForSelector("text=Administrator access required", { timeout: 10000 });
check(true, "normal user sees access-required message, not the dashboard");

// Log back in as admin.
await page.locator("button", { hasText: "Log out" }).click();
await page.waitForURL(`${BASE}/`, { timeout: 10000 });
await page.goto(`${BASE}/login?next=/admin`, { waitUntil: "networkidle" });
await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
await page.locator('input[type="password"]').fill(ADMIN_PW);
await submitBtn().click();
await page.waitForURL(/\/admin/, { timeout: 10000 });
await page.waitForSelector("text=Administration", { timeout: 10000 });
check(true, "admin signs back in");

// 6. Simulate server-side session revocation (expired/revoked session).
const raw = new DatabaseSync(DB_FILE);
raw.prepare("UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL").run(Date.now());
raw.close();
await page.reload({ waitUntil: "commit" });
await page.waitForURL(/\/login\?.*reason=expired/, { timeout: 15000 });
check(true, "revoked session redirects to login with reason=expired", page.url());
await page.waitForSelector("text=session expired or was revoked", { timeout: 10000 });
check(true, "login page explains the expired session");
await page.screenshot({ path: path.join(SHOTS, "browser-session-expired.png") });

// 7. Setup page permanently unavailable after setup (anonymous view).
await page.goto(`${BASE}/admin/setup`, { waitUntil: "networkidle" });
const bodyText = await page.locator("body").innerText();
check(bodyText.includes("setup form is closed"), "setup page shows closed state after setup");
check((await page.locator('button[type="submit"], form button[type="submit"]').count()) === 0, "no setup form/submit offered after setup");

check(pageErrors.length === 0, "no page errors during journey", pageErrors.join(" | "));

await browser.close();
console.log(`\n${results.length - failures} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
