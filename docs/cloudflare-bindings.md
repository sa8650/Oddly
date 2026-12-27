# Cloudflare bindings — what this project uses

One D1 database and one R2 bucket. Nothing else.

## D1 — `DB` (binding name: `DB`)

- Created with `npx wrangler d1 create oddly-db`.
- `database_id` goes in `wrangler.toml` — the database **name**, never the
  account ID.
- Local dev state lives in `.wrangler/state/v3/d1` (gitignored).
- Migrations: `migrations/0001_init.sql` — applied via
  `npx wrangler d1 migrations apply oddly-db --local` (local) or
  `--remote` (production).

### Schema (summary)

| Table | Purpose |
|---|---|
| `users` | identities (email, status, password hashes, OTP secrets, trade restriction flags) |
| `user_sessions` | session tokens (revoked on logout / password reset) |
| `email_verifications` | OTP records (signup / reset / email_change) |
| `password_resets` | password reset records |
| `user_profiles` | public profile (username, bio, avatar URLs, privacy) |
| `user_balances` | per-user credit balance (CHECK balance >= 0) |
| `credit_ledger` | append-only movement log (idempotency via unique txn) |
| `credit_transfers` | user-to-user transfer records (disabled by default) |
| `categories` | market categories (is_restricted, sort order) |
| `markets` | market state (status, closes_at, fee, liquidity, volume…) |
| `market_outcomes` | YES/NO reserves (invariant YES × NO = k) |
| `market_prices` | latest price per market (upserted each trade) |
| `market_price_history` | time-series chart points |
| `orders` | limit/market orders (partial fills, idempotency keys) |
| `trades` | executed trades (one row per fill) |
| `positions` | per-user open/resolved positions |
| `market_resolutions` | public resolution record (outcome, evidence) |
| `market_settlements` | idempotent settlement log (unique market_id) |
| `market_comments` | comments (threaded, likes, soft-delete) |
| `comment_reactions` | comment likes (one per user per comment) |
| `comment_reports` | moderation queue |
| `notifications` | per-user notifications (in-app) |
| `user_notification_settings` | per-user email/in-app preferences |
| `promotional_campaigns` | admin-managed free-credit campaigns |
| `promotional_claims` | per-user campaign claims (UNIQUE per user/campaign/code) |
| `user_activity` | recent-activity log |
| `admin_users` | role grants (super_admin / admin / moderator) |
| `admin_audit_logs` | full admin action audit trail |
| `platform_settings` | runtime config (whitelisted for console writes) |

## R2 — `R2` (binding name: `R2`)

- Created with `npx wrangler r2 bucket create oddly-media`.
- Bucket names live in `wrangler.toml`; no account IDs.
- Used for: avatar images, market banner/image uploads.
- `serveMedia` (`functions/routes/users.ts`) serves R2 objects through the
  `/api/media/<key>` route with sensible cache headers.
- R2 keys are user-generated (`avatars/<user_id>/<uuid>.<ext>`); the server
  clamps path segments to prevent `..` traversal.

## Not used (by design)

- KV / Durable Objects / Workers KV — unnecessary complexity, one DB suffices.
- A separate image CDN — the `/api/media/*` route already serves from R2.
- WebSockets / Durable Objects for live updates — polling for now.

## Secrets and non-secrets

- **Non-secret** (`wrangler.toml [vars]`, also in the Pages dashboard env
  vars): `ENVIRONMENT`, `SITE_NAME`, `JWT_ISSUER`, `TOKEN_TTL_SECONDS`,
  `OTP_TTL_SECONDS`, `EMAIL_PROVIDER`, `EMAIL_FROM`, `TRANSFERS_ENABLED`,
  `SIGNUP_CREDITS_ENABLED`, `DEFAULT_SIGNUP_CREDITS`, `MAX_PROMO_CREDITS`,
  `MARKET_FEE_BPS`, `MAINTENANCE_MODE`.
- **Secret** (`wrangler pages secret put <NAME>`): `JWT_SECRET`, `RESEND_API_KEY`
  / `MAILGUN_API_KEY` (when email is configured), `ADMIN_BOOTSTRAP_TOKEN`
  (one-time, deleted after bootstrap).
