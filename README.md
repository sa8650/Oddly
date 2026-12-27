# Oddly — prediction markets for virtual credits

**Oddly** is a Polymarket-inspired prediction-market platform built for the
Cloudflare stack: React + TS + Vite + Tailwind on the front end, Cloudflare
Pages Functions on the back, one D1 database and one R2 bucket.

> ⚠️ **Virtual credits only.** There is no real-money, deposit, or withdrawal
> functionality. No real money is ever exchanged, and the admin console can
> only manage the platform — never external funds.

## What it does

- Public market discovery with filters (status / category / search / sort).
- CPMM (constant-product) AMM engine — YES/NO markets, integer-scaled shares.
- Market orders, limit orders, partial fills, cancel, confirm, expiry.
- Atomic ledger — every credit movement is one D1 batch.
- Auth — email verification via OTP, password-reset via OTP, signup credits.
- Portfolio — positions, orders, transactions, overview.
- Leaderboard — realized P&L / most active / most accurate.
- Comments with likes and moderation (reports).
- Notifications (in-app + optional email).
- Promotional campaigns (public claim + admin-managed).
- Admin console — dashboard, users, markets, credits, categories, settings, audit log.
- India compliance gating — restricted categories cannot be auto-published;
  restricted markets require approval.

## Strict design decisions

- **One D1 database, one R2 bucket.** No other data stores.
- **Integer-only accounting.** Shares are scaled by `SHARE_SCALE = 1_000_000`.
  All money math is BigInt / integer Python-style arithmetic — never float.
- **Atomic execution.** A trade = one `env.DB.batch([...])` covering reserves,
  volume, trade, order fill, position, ledger, price snapshot, and history —
  or it does not happen.
- **Idempotency.** Order idempotency keys, ledger uniqueness, settlement
  uniqueness.
- **Never trust the frontend.** All pricing, balances, roles, and settlement
  decisions live in server code.
- **Transfers are disabled by default** (pending legal approval). See
  `DEPLOYMENT.md` for the explicit flag and audit trail.

## Quick start (local)

Prereqs: Node 20+, npm, wrangler.

```bash
npm install
cp wrangler.local.toml.example wrangler.local.toml   # local-only, gitignored
cp .dev.vars.example .dev.vars      # fill in JWT_SECRET
npm run d1:migrate:local            # local D1 → .wrangler/state (gitignored)
npm run dev                         # Vite + HMR on :5173
# In another terminal:
npm run pages:dev                   # Pages Functions + local D1 + local R2 on :8788
```

The Vite dev server proxies `/api/*` → `127.0.0.1:8788`, which serves the
Pages Functions worker + local D1 + local R2.

Open http://localhost:5173 — no seeded demo data. Use the admin console to
bootstrap your first super-admin (one-time bootstrap, gated by
`ADMIN_BOOTSTRAP_TOKEN` — see DEPLOYMENT.md).

## Build

```bash
npm run build             # typecheck frontend + vite build → dist/
```

## Tests and checks

```bash
npm run typecheck:functions     # tsc — functions/
npm run typecheck:frontend      # tsc — src/
npm run test:engine            # CPMM engine unit tests (12 tests)
```

## Structure

```
shared/market-engine.ts     pure CPMM engine (shared between worker + tests)
functions/
  api/[[path]].ts           single catch-all → router dispatch
  _lib/                     auth, ledger, market engine driver, settlement,
                            settings, audit, email, http, router, core
  routes/                   11 page-modelled route modules
  routes/users.ts           exports serveMedia() used by the catch-all
migrations/0001_init.sql     full schema (users, markets, trades, ledger, ...)
src/                        React 18 + TS + Vite + Tailwind SPA
tests/engine.test.ts        CPMM unit tests
```

## API overview (all under /api)

| Area | Routes |
|---|---|
| Auth | `POST /auth/register` · `/verify-otp` · `/resend-otp` · `/login` · `/logout` · `/forgot` · `/reset` · `/change-password` · `/bootstrap` (one-time) |
| Markets | `GET /markets` · `GET /markets/:id` · `GET /markets/:id/history` · `GET /markets/categories` · `POST /markets` (admin) |
| Trading | `POST /orders` · `GET /orders/:id` · `DELETE /orders/:id` · `GET /markets/:id/orders` · `POST /markets/:id/sweep` |
| Portfolio | `GET /portfolio/overview` · `/positions` · `/orders` · `/transactions` · `/transfers` |
| Comments | `GET/POST /markets/:id/comments` · `POST /comments/:id/like` · `POST /comments/:id/report` · `DELETE /comments/:id` |
| Leaderboard | `GET /leaderboard` · `GET /leaderboard/me` |
| Campaigns | `GET /campaigns` · `POST /campaigns/:id/claim` · admin `/admin/campaigns` |
| Transfers | `GET /transfers/status` · `GET /transfers` · `POST /transfers` (disabled by default) |
| Notifications | `GET /notifications` · `POST /notifications/:id/read` · `POST /notifications/read-all` · `GET/PUT /notifications/preferences` |
| Admin | `/health` · `/admin/dashboard` · `/admin/users` · `/admin/markets` · `/admin/credits` · `/admin/categories` · `/admin/settings` · `/admin/audit` · `/admin/transfers` · `/admin/campaigns` · `/admin/reports` |

Roles: `public`, `user` (signed-in), `admin` (super_admin/admin), `moderator`
(super_admin/admin/moderator). Authorization is re-checked in handlers even
though the router enforces it at dispatch.

## Deploy

See `DEPLOYMENT.md` — Cloudflare Pages + D1 migrations + R2 + secrets.
Never commit `.dev.vars`, real D1/R2 identifiers, or the PAT.
