# Cloudflare bindings — what this project uses

One D1 database and one R2 bucket. Nothing else.

## Where the infra config lives

- **Production** (Pages): bindings and secrets live in the dashboard —
  Pages → Project → Settings → Functions/Bindings and Settings/Variables.
  The committed `wrangler.toml` contains no bindings and no application
  settings — deliberately.
- **Local development**: bindings are passed at the command line in
  `npm run pages:dev` (`--d1 DB=local-DB --r2 R2=local-r2`), and migrations
  run via a gitignored `wrangler.local.toml` (see `wrangler.local.toml.example`).
  `wrangler pages dev` does **not** support a custom `--config` path, so the
  two stay in sync by agreement: identical local ids in both places.
- **Production migrations**: a gitignored `wrangler.production.toml` (see
  `wrangler.production.toml.example`) — holds the real production
  `database_id`, never committed.

## D1 — `DB` (binding name: `DB`)

- Created with `npx wrangler d1 create oddly-db`.
- The production `database_id` lives in Cloudflare Pages Settings (binding
  `DB`) and in your gitignored `wrangler.production.toml` — never in
  `wrangler.toml`.
- Local dev state lives in `.wrangler/state/v3/d1` (gitignored), shared by
  `wrangler pages dev` and `npm run d1:migrate:local`.
- Migrations: `migrations/0001_init.sql` — applied via
  `npm run d1:migrate:local` (local) or `npm run d1:migrate:remote`
  (production).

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
- The production bucket name lives in Cloudflare Pages Settings (binding
  `R2`) — never in `wrangler.toml`.
- Used for: avatar images, market banner/image uploads.
- `serveMedia` (`functions/routes/users.ts`) serves R2 objects through the
  `/api/media/<key>` route with sensible cache headers.
- R2 keys are user-generated (`avatars/<user_id>/<uuid>.<ext>`); the server
  clamps path segments to prevent `..` traversal.
- Local dev state lives in `.wrangler/state/v3/r2` (gitignored).

## Not used (by design)

- KV / Durable Objects — unnecessary complexity, one DB suffices.
- A separate image CDN — the `/api/media/*` route already serves from R2.
- WebSockets / Durable Objects for live updates — polling for now.

## Non-secret variables (Pages Settings → Variables, plain text)

Runtime infra only — these are not application settings:

`ENVIRONMENT`, `APP_URL`, `JWT_ISSUER`, `TOKEN_TTL_SECONDS`,
`OTP_TTL_SECONDS`, `EMAIL_PROVIDER`, `EMAIL_FROM`

## Secrets (Pages Settings → Variables, encrypted Secrets)

`JWT_SECRET`, `ADMIN_BOOTSTRAP_TOKEN` (one-time, deleted after bootstrap),
`RESEND_API_KEY` / `MAILGUN_API_KEY` (when email is configured).

## Product/business settings (D1 `platform_settings`, Admin Console)

All changeable product/business settings live in D1 (`platform_settings`)
and are managed from the **Admin Console → Settings** tab — none of them are
env vars. The whitelist accepted by the settings API
(`functions/routes/admin.ts`):

`maintenance_mode`, `registration_enabled`, `signup_credits_enabled`,
`default_signup_credits`, `max_promo_credits`, `transfers_enabled`,
`transfer_max_amount`, `transfer_fee_bps`, `market_fee_bps`, `site_name`,
`default_liquidity_credits`, `min_age`, `allowed_countries`,
`compliance_config`, `compliance_auto_publish_restricted`

Code (`functions/routes/*.ts`, `functions/_lib/settings.ts`) reads them via
`getSetting` / `getSettingFlag` / `getSettingNumber`. Env vars are never used
for application settings.
