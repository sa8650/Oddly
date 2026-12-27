# Testing

## Automated
- `npm run typecheck`: frontend, worker, and test configs. Passing.
- `npm run test:engine`: 24 engine assertions (matching, settlement, pair types). Passing.
- `npm run test:integration`: 42 assertions against real SQLite using the 0001 and 0002 migrations. Covers funding, MINT, TRANSFER, self-cross rejection, idempotent replay, price-protected partial fills, cancellation releases, insufficient balance, share checks, resolution, idempotent settlement, and conservation of credits. Passing.

## End-to-end (local harness, real router and SQL)
- Bootstrap superadmin, register, OTP verify, login, signup reward (100000 units). Verified.
- Admin market creation, submit, approve (open). Verified after fixing an `opens_at` SQL error.
- Limit order rests with reserve; opposing order fills as MINT at 60/40; book, trades, history, positions, and wallets return consistent integer values. Verified.
- Browser renders (Chromium headless) at 1440, 900, and 390 px for markets, market detail, portfolio, register, admin dashboard, markets, and settings. No page or console errors. Screenshots in `docs/screenshots/`.

## Not yet tested
- Settlement via HTTP, comments/likes/reports, disputes, transfers between users, notifications delivery, sessions revoke (fixed, not re-run), password reset, account deletion.
- R2 media upload and authorized retrieval.
- Migration on an existing-schema database (only fresh database tested).
- Payment modules (locked; not exercised).
- Production Cloudflare deployment, Preview/Production separation, `npm audit` findings (11 reported at install, not reviewed).
