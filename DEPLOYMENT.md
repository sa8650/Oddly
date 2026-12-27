# Oddly — Deployment guide

This guide walks through a clean Cloudflare deployment from zero. All
sensitive values live in secrets — never in the repository.

## Pre-flight

- A Cloudflare account with Pages + D1 + R2 available.
- Node 20+ and npm on the local machine.
- `wrangler` authenticated (`npx wrangler login`).

## 1. Create the resources

```bash
# D1 — ONE database
npx wrangler d1 create oddly-db
# → copy the "database_id" into wrangler.toml (see Step 2)

# R2 — ONE bucket
npx wrangler r2 bucket create oddly-media
```

## 2. Configure wrangler.toml

In `wrangler.toml`, replace the placeholder:

```toml
[[d1_databases]]
binding = "DB"
database_name = "oddly-db"
database_id = "<paste-your-id-here>"   # NOT the database name
```

Set the R2 binding (bucket name + preview bucket) as already in the file.
Do **not** put any account IDs, tokens, or secrets in the file.

## 3. Apply migrations

```bash
npx wrangler d1 migrations apply oddly-db --remote
```

This is idempotent (D1 tracks applied migrations by file name).

## 4. Set secrets

```bash
# Required — HMAC signing secret for session JWTs (min 32 bytes, random)
npx wrangler pages secret put JWT_SECRET

# Optional — email provider
npx wrangler pages secret put RESEND_API_KEY        # if using Resend
# or
npx wrangler pages secret put MAILGUN_API_KEY        # if using Mailgun

# Optional — one-time bootstrap token for the first super-admin
npx wrangler pages secret put ADMIN_BOOTSTRAP_TOKEN # strong random string, then delete the var after bootstrap
```

Add the **non-secret** config to `wrangler.toml [vars]`:

- `ENVIRONMENT = "production"`
- `SITE_NAME = "Oddly"`
- `APP_URL = "https://your-pages-domain.pages.dev"`
- `TOKEN_TTL_SECONDS`, `OTP_TTL_SECONDS`, `EMAIL_PROVIDER`, `EMAIL_FROM`
- `TRANSFERS_ENABLED = "false"`
- `SIGNUP_CREDITS_ENABLED`, `DEFAULT_SIGNUP_CREDITS`, `MAX_PROMO_CREDITS`
- `MARKET_FEE_BPS = "0"`
- `MAINTENANCE_MODE = "false"`

## 5. Build and deploy

```bash
npm install
npm run build                        # typecheck + dist/
npx wrangler pages deploy dist
```

Set the Pages project environment variables to mirror `wrangler.toml [vars]`
(Pages reads them from the dashboard, not from the file — re-check in the
project settings).

## 6. First super-admin (one-time)

1. Visit `https://your-domain/register`.
2. Submit the bootstrap via the API using the token:

```bash
curl -X POST https://your-domain/api/auth/bootstrap \
  -H 'content-type: application/json' \
  -d '{"token":"<ADMIN_BOOTSTRAP_TOKEN>","email":"you@example.com","password":"<strong password>","displayName":"Admin","username":"admin"}'
```

3. **Immediately delete the `ADMIN_BOOTSTRAP_TOKEN` secret** — the bootstrap
   closes permanently once an admin exists (defense in depth).

## 7. India compliance gating

Restricted categories (e.g. politics, elections) are marked
`is_restricted = 1` in the `categories` table. They stay visible but cannot
be auto-published to `open` — the admin must approve a market for a
restricted category manually. `compliance_auto_publish_restricted` is an
explicit, disabled-by-default override in `platform_settings`.

## 8. Transfers — disabled by default

`transfers_enabled` defaults to `false` everywhere (non-secret var +
`platform_settings`). There is no deposit/withdraw UI, period. To enable
transfers you must:

1. Obtain legal approval (written, by a qualified attorney).
2. Set `transfers_enabled=true` in the admin console (Settings tab), or in
   `wrangler.toml [vars]`, after legal sign-off.
3. Keep a paper trail — every admin settings change is audit-logged.

## 9. Smoke test after deploy

```bash
curl https://your-domain/api/health
curl https://your-domain/api/markets
curl https://your-domain/api/campaigns
```

Then in the UI: log in as the bootstrapped super-admin, create one draft
market, submit it, approve it, and place a test order as a second user.
