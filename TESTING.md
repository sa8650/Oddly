# Testing

## Automated

- `npm run typecheck`: frontend, worker, and test configs. Passing.
- `npm run test:engine`: 24 engine assertions (matching, settlement, pair types). Passing.
- `npm run test:integration`: integration suite (42), credentials and bootstrap suite (77), redirect suite (12), and auth-state suite (20) and production-repair suite (66). Passing.
- `worker/__tests__/production-repair.test.ts` (53 checks, real router and SQLite, Resend mocked at `fetch`):
  - Setup: `GET /api/setup/status` before/after bootstrap; bootstrap via the page body secret; wrong secret 401 without echo; second attempt and missing-secret both 404; two concurrent bootstraps yield exactly one superadmin and no orphan account; bootstrap admin can sign in, `/me` reports the role, dashboard loads, anonymous admin API is 401.
  - Health: 200 with database up, 503 before migrations.
  - Registration with verification OFF: 201 without contacting Resend, immediate login, `/me` and gated wallet endpoints work, signup reward paid; duplicate verified email gives 409 with `field=email`.
  - Registration validation and rollback: invalid email/weak password/duplicate username return field-tagged 400/409; with verification ON and no email configured, registration returns 503 `EMAIL_FAILED`, leaves no user or balance row, and the same registration succeeds cleanly after email is configured, then OTP verify and login work.
  - Verification toggle: an account created unverified while ON can sign in and use gated endpoints while OFF, is blocked again when ON is restored, and the toggle is written to the audit log.
  - Appearance/branding: admin PATCH persists default theme/accent/site name/announcement/logo and exposes them publicly; invalid hex, theme, and unsafe logo URL are rejected; regular users cannot change settings.
  - Public profile endpoint responds; market creation honors an uploaded image media id and rejects unknown media ids.
- `npx tsx worker/__tests__/nav.test.ts`: 12 cases for the post-login redirect guard (`safeNext`). Passing.
- `worker/__tests__/auth-state.test.ts` (20 checks: the pure session-preservation rules used by the frontend AuthProvider — network/5xx/403/400 preserve a signed-in session and surface an error, 401 SESSION_INVALID/UNAUTHENTICATED and 200 user:null are the only paths that clear it, wallet:null keeps the last known wallet, retry backoff is clamped), and
- Session lifecycle (part of the production-repair suite): `/me` without a cookie is 200 user:null; with a bogus/expired/revoked cookie it is 401 SESSION_INVALID and clears the cookie; a valid session survives repeated `/me` calls and a missing wallet row; logout revokes so the old cookie becomes SESSION_INVALID; normal users still get 403 on admin APIs.
- `worker/__tests__/integrations.test.ts` (77 checks, real router and SQLite, Resend mocked at `fetch`):
  - Migrations: fresh database applies 0001 to 0003 in order; an existing 0001+0002 database upgrades by applying only 0003 with data preserved; migration SQL contains no comments.
  - Bootstrap: missing or wrong secret rejected (401, secret not echoed); correct secret creates the superadmin (201); second attempt returns 404; weak password rejected for a new account; password under 14 characters rejected; unavailable without `ADMIN_BOOTSTRAP_SECRET` (404); rate limit at 5 per hour per IP (429); existing account keeps its original password and is marked verified; suspended account refused (409).
  - Access control: anonymous (401), regular user (403), moderator without settings permission (403), missing CSRF header (403).
  - Credentials: key saved encrypted (`key_version` 1, 96-bit IV, AES-GCM); each save uses a fresh IV; tampered ciphertext rejected; record unreadable under a different `SESSION_SECRET`; plaintext key appears in no database table, in no API response, in no audit record, and in no outbound email content.
  - Sender: invalid address rejected; display-name form accepted; the generic settings endpoint cannot change it.
  - Test email: sent with the stored key in the Authorization header, the configured sender, and the administrator's address; provider refusal and network failure produce clear, generic messages; result and timestamp stored.
  - Signup verification, resend verification, and password reset OTP emails all use the configured provider path; no success is reported when the key is missing.
  - Clear requires `REMOVE`; a cleared key makes sending fail with "not configured"; signup returns 503 rather than pretending success.
  - Source hygiene: no code references the removed bootstrap or Resend environment variables.
- `npm audit`: 0 vulnerabilities after upgrading vite 8, @vitejs/plugin-react 6, wrangler 4, and react-router-dom 7.

## End-to-end over HTTP (`scripts/e2e.mjs`)

Run against the local harness on a fresh database:

1. Start the harness: `PORT=8788 ADMIN_BOOTSTRAP_SECRET=local-bootstrap-secret-0123456789 npx tsx scripts/local-server.ts`. The script bootstraps `admin@oddly.test` with password `Local-Admin-Pass-123!` and saves a test Resend key and sender through the admin API.
2. Run: `BASE=http://localhost:8788 DB=.local/oddly.db node scripts/e2e.mjs`

The script requires a fresh `.local/oddly.db`. Transfers and rate limits are stateful, so a reused database produces false failures. Delete `.local/oddly.db*` and `.local/outbox.log` before each run. Last result: 96 passed, 0 failed.

Covered: bootstrap superadmin, registration, email OTP verify, login, signup reward, admin market creation and approval, limit orders with reserve and MINT fill, comments, edits, likes and unlike, reports, moderation (hidden comments removed from regular views, still flagged for moderators), YES settlement with idempotent repeat, CANCELLED refund at 50 units per share, disputes, transfers (disabled by default, enabled by admin, replay-safe, receipts for sender and recipient), notifications and mark-all-read, password reset by OTP with old password rejected, login history, session listing and revocation, logout, account deletion (refused while balance remains, allowed when empty, deleted account cannot log in), media upload (valid PNG, byte-sniffing rejection, size limit, role check, payment evidence locked), and payments locked (funding, withdrawal, admin queues refused; admin cannot enable payments through settings).

Ledger checks after the run: balances equal minted credits (conservation), no negative balances, every ledger idempotency key unique, and no duplicate per-user settlement payouts or refunds. The duplicate check was validated by planting a duplicate in a copy of the database and confirming detection.

## Browser check (Admin Console, Email configuration)

Chromium headless, 1440 px wide, against the local harness. The saved key was not in the DOM or in any input value. The key field is a password input. The test email returned "Resend accepted the test email". No page errors. Screenshot: `/tmp/pw/email-after.png` (not committed).

## Migrations

- Fresh database: 0001 then 0002. 71 schema objects, 18 categories, 23 platform settings.
- Existing-schema path: a database at 0001 upgraded with 0002 produces an identical schema and identical row counts to a fresh build.
- Migration files contain no comments.
- `0003_integration_credentials.sql` applies to a database already at 0002 and keeps existing rows (checked by the integrations suite and by the harness, which applied it on startup).

## Browser (Chromium headless, `docs/screenshots/`)

Desktop 1440×900, tablet 900×1100, mobile 390×844. Markets, market detail, portfolio, register, admin dashboard, admin markets, and admin settings. No page errors, console errors, or 5xx responses. Desktop market detail, portfolio, admin dashboard, and mobile markets were inspected visually.

## Not yet tested

- Real Resend delivery. The build sandbox cannot reach `api.resend.com`, so every Resend call was verified against a mock or the harness stand-in. The test email in a deployed environment is the first real provider check.
- Cloudflare Pages deployment, Production and Preview separation, the `_redirects` SPA fallback in production, and the bootstrap request against the production URL. No Cloudflare credentials are available in the sandbox.
- Removal of `ADMIN_BOOTSTRAP_SECRET` from Pages after the first superadmin is created.
- R2 media. The harness uses an in-memory R2 stand-in, so upload, validation, and authorization are tested but not the R2 service.
- Payment modules while enabled. They are locked by design and only the locked behavior was tested.
- Browser-driven forms beyond login and the email panel (order entry, comment posting, admin market creation), and visual review of tablet screenshots from this round.
- The admin market form now uploads `market_image`/`market_banner` media and passes the ids at creation (covered by the production-repair suite).
- Real-browser journey (`scripts/browser-journey.mjs`): written and ready (setup form -> create superadmin -> login -> /admin -> reload -> abort /api/auth/me once and confirm the session survives -> normal-user 403s -> revoke sessions and confirm the expired-session redirect -> setup permanently closed, with screenshots). It could NOT be executed in the build sandbox: no browser binary is installed and every download source (Playwright CDN, Electron GitHub assets, Debian mirrors for libnss3/libnspr4) is blocked by the sandbox egress policy. The identical request sequence was executed over HTTP against the harness (bootstrap 201 -> status closed -> second attempt 404 -> login -> /me reloads -> dashboard 200 -> normal user 403 -> session revocation -> 401 SESSION_INVALID), and the frontend network-failure decision logic is covered by the auth-state unit tests. Run `node scripts/browser-journey.mjs` where Chromium is available (install with `npm install --no-save playwright-core @sparticuz/chromium` on a host with libnss3) against a fresh harness database.
- Email notifications: the notification system is in-app only. No existing code sends notification emails, so the Resend path is used for OTP and reset emails only.
