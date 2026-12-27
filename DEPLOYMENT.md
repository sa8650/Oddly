# Oddly — Deployment guide

This guide walks through a clean Cloudflare deployment from zero. All
sensitive values live in Cloudflare Pages secrets — never in the repository.

## Pre-flight

- A Cloudflare account with Pages + D1 + R2 available.
- Node 20+ and npm on the local machine.
- `wrangler` authenticated (`npx wrangler login`).

## 1. Create the resources (one-time)

```bash
# D1 — ONE database
npx wrangler d1 create oddly-db
# → copy the "database_id" into Cloudflare Pages settings (see Step 2), and
#   into your gitignored wrangler.production.toml (see Step 3).

# R2 — ONE bucket
npx wrangler r2 bucket create oddly-media
```

No new resources are created or needed beyond these two. Nothing else.

## 2. Configure bindings in Cloudflare Pages (production)

The committed `wrangler.toml` is deliberately binding-free. Production
infrastructure configuration lives in the Pages dashboard, not in git:

**Pages → Project → Settings → Functions → Bindings:**

- Add a **D1** binding named **`DB`** → the existing `oddly-db` database.
- Add an **R2** binding named **`R2`** → the existing `oddly-media` bucket.

Do **not** add bindings to `wrangler.toml` — Pages reads bindings from
Settings, not the file.

Non-secret runtime config (`ENVIRONMENT`, `APP_URL`, `JWT_ISSUER`,
`TOKEN_TTL_SECONDS`, `OTP_TTL_SECONDS`, `EMAIL_PROVIDER`, `EMAIL_FROM`)
lives in **Pages → Project → Settings → Variables and Secrets** as
**plain text** variables.

Secrets live in the same panel as **encrypted Secrets**:

| Secret | Required | Notes |
|---|---|---|
| `JWT_SECRET` | yes | HMAC signing secret for session JWTs (min 32 bytes, random) |
| `ADMIN_BOOTSTRAP_TOKEN` | one-time | first super-admin only — delete after bootstrap |
| `RESEND_API_KEY` / `MAILGUN_API_KEY` | email only | whichever email provider you use |

Set them with `npx wrangler pages secret put <NAME>` (or the dashboard).

**Product/business settings are NOT env vars.** They are stored in D1
(`platform_settings`) and managed from the Admin Console → Settings tab.
See `docs/cloudflare-bindings.md` for the full list. There is intentionally
no `[vars]` section in `wrangler.toml`.

## 3. Apply migrations

Local (uses the gitignored `wrangler.local.toml`, matching the ids used by
`wrangler pages dev`):

```bash
cp wrangler.local.toml.example wrangler.local.toml
# then: npm run d1:migrate:local
```

Remote (production) — uses a gitignored `wrangler.production.toml` with the
**real** production database id (never committed):

```bash
cp wrangler.production.toml.example wrangler.production.toml
# paste your production database_id into wrangler.production.toml
# then: npm run d1:migrate:remote
```

This is idempotent (D1 tracks applied migrations by file name).

## 4. Build and deploy

```bash
npm install
npm run build                        # typecheck + dist/
npm run deploy                       # wrangler pages deploy dist
```

## 5. First super-admin (one-time)

1. Visit `https://your-domain/register`.
2. Submit the bootstrap via the API using the token:

```bash
curl -X POST https://your-domain/api/auth/bootstrap \
  -H 'content-type: application/json' \
  -d '{"token":"<ADMIN_BOOTSTRAP_TOKEN>","email":"you@example.com","password":"<strong password>","displayName":"Admin","username":"admin"}'
```

3. **Immediately delete the `ADMIN_BOOTSTRAP_TOKEN` secret** — the bootstrap
   closes permanently once an admin exists (defense in depth).

## 6. India compliance gating

Restricted categories (e.g. politics, elections) are marked
`is_restricted = 1` in the `categories` table. They stay visible but cannot
be auto-published to `open` — the admin must approve a market for a
restricted category manually. `compliance_auto_publish_restricted` is an
explicit, disabled-by-default override in `platform_settings`.

## 7. Transfers — disabled by default

`transfers_enabled` defaults to `false` everywhere (D1 `platform_settings`).
There is no deposit/withdraw UI, period. To enable transfers you must:

1. Obtain legal approval (written, by a qualified attorney).
2. Set `transfers_enabled=true` in the Admin Console → Settings tab (the
   only UI path — there is no env-var override), after legal sign-off.
3. Keep a paper trail — every admin settings change is audit-logged.

## 8. Smoke test after deploy

```bash
curl https://your-domain/api/health
curl https://your-domain/api/markets
curl https://your-domain/api/campaigns
```

Then in the UI: log in as the bootstrapped super-admin, create one draft
market, submit it, approve it, and place a test order as a second user.
