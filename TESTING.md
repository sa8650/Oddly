# Testing

## Automated

- `npm run typecheck`: frontend, worker, and test configs. Passing.
- `npm run test:engine`: 24 engine assertions (matching, settlement, pair types). Passing.
- `npm run test:integration` (`npx tsx worker/__tests__/integration.test.ts`): 42 assertions against real SQLite using the 0001 and 0002 migrations. Passing.
- `npx tsx worker/__tests__/nav.test.ts`: 12 cases for the post-login redirect guard (`safeNext`), including `//host`, `/\host`, schemes, and control characters. Passing.
- `npm audit`: 0 vulnerabilities after upgrading vite 8, @vitejs/plugin-react 6, wrangler 4, and react-router-dom 7.

## End-to-end over HTTP (`scripts/e2e.mjs`)

Run against the local harness on a fresh database:

1. Start the harness: `PORT=8788 BOOTSTRAP_ADMIN_EMAIL=admin@oddly.test BOOTSTRAP_ADMIN_PASSWORD=local-admin-pass-123 npx tsx scripts/local-server.ts`
2. Run: `BASE=http://localhost:8788 DB=.local/oddly.db node scripts/e2e.mjs`

The script requires a fresh `.local/oddly.db`. Transfers and rate limits are stateful, so a reused database produces false failures. Delete `.local/oddly.db*` and `.local/outbox.log` before each run. Last result: 94 passed, 0 failed.

Covered: bootstrap superadmin, registration, email OTP verify, login, signup reward, admin market creation and approval, limit orders with reserve and MINT fill, comments, edits, likes and unlike, reports, moderation (hidden comments removed from regular views, still flagged for moderators), YES settlement with idempotent repeat, CANCELLED refund at 50 units per share, disputes, transfers (disabled by default, enabled by admin, replay-safe, receipts for sender and recipient), notifications and mark-all-read, password reset by OTP with old password rejected, login history, session listing and revocation, logout, account deletion (refused while balance remains, allowed when empty, deleted account cannot log in), media upload (valid PNG, byte-sniffing rejection, size limit, role check, payment evidence locked), and payments locked (funding, withdrawal, admin queues refused; admin cannot enable payments through settings).

Ledger checks after the run: balances equal minted credits (conservation), no negative balances, every ledger idempotency key unique, and no duplicate per-user settlement payouts or refunds. The duplicate check was validated by planting a duplicate in a copy of the database and confirming detection.

## Migrations

- Fresh database: 0001 then 0002. 71 schema objects, 18 categories, 23 platform settings.
- Existing-schema path: a database at 0001 upgraded with 0002 produces an identical schema and identical row counts to a fresh build.
- Migration files contain no comments.

## Browser (Chromium headless, `docs/screenshots/`)

Desktop 1440×900, tablet 900×1100, mobile 390×844. Markets, market detail, portfolio, register, admin dashboard, admin markets, and admin settings. No page errors, console errors, or 5xx responses. Desktop market detail, portfolio, admin dashboard, and mobile markets were inspected visually.

## Not yet tested

- Cloudflare Pages deployment, Production and Preview separation, and the `_redirects` SPA fallback behavior in production. No Cloudflare credentials are available in the sandbox.
- R2 media. The harness uses an in-memory R2 stand-in, so the upload, validation, and authorization logic is tested but not the R2 service.
- Real email delivery through the configured provider. OTP and reset codes were read from the local outbox.
- Payment modules while enabled. They are locked by design and only the locked behavior was tested.
- Browser-driven forms beyond login (order entry, comment posting, admin market creation), and visual review of tablet screenshots.
- The admin market form has no image or banner upload, although the API supports `market_image` and `market_banner`.
