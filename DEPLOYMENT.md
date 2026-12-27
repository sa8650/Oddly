# Deployment

## Pages project
- Build command: `npm run build`. Output directory: `dist`.
- `wrangler.toml` contains only `name`, `pages_build_output_dir`, `compatibility_date`, and `compatibility_flags`. Do not add bindings, IDs, or secrets to it.

## Bindings (Pages Settings, separately for Production and Preview)
- D1 database bound as `DB`.
- R2 bucket bound as `R2`.

## Secrets (Pages encrypted secrets)
- `SESSION_SECRET`
- `PAYMENT_OPERATIONS_ENABLED=false`. Keep `false`. The Admin Console cannot change it.
- `PAYMENT_ENCRYPTION_KEY` (required before any payout details are stored)
- `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (remove after creating the first superadmin)
- `RESEND_API_KEY` and `EMAIL_FROM` (optional; without them, codes cannot be delivered)

Plain variables: none are required. `APP_ORIGIN` is optional for the origin check.

## Migrations
Apply in order with `wrangler d1 migrations apply DB --remote` or by running each file against the database. Migrations are forward-only. Never reset production. `0001_init.sql` creates the schema; `0002_seed_defaults.sql` inserts categories, system users, and platform settings only.

## First run
1. Deploy, apply migrations, set the secrets above.
2. `POST /api/setup/bootstrap-admin` with the bootstrap credentials creates the first superadmin. This route only works while no superadmin exists.
3. Remove the bootstrap secrets from Pages.

## Payment activation (not active)
Funding and withdrawal flows are implemented behind `PAYMENT_OPERATIONS_ENABLED`. Enabling them requires a separate review of the payment provider, reconciliation procedure, and manual payout workflow. No real money moves while the flag is `false`.

## Deployment status
Not deployed. No Cloudflare resources were created in this session.
