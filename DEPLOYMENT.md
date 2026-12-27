# Deployment

## Pages project
- Build command: `npm run build`. Output directory: `dist`.
- Compatibility date `2024-09-23` and flag `nodejs_compat` are set in Pages Settings, under Functions compatibility.
- The repository has no `wrangler.toml`. Its presence (with `pages_build_output_dir`) switches Pages to Wrangler-managed configuration, which hides Dashboard bindings and variables. Do not add one back for production.

## Bindings (Pages Settings > Bindings, separately for Production and Preview)
- D1 database bound as `DB`.
- R2 bucket bound as `R2`.
- Application code reads `env.DB` and `env.R2` only.

## Plain variables (Pages Settings > Variables and Secrets, type "Text")
- `EMAIL_FROM` (optional, sender address for verification email).
- `APP_ORIGIN` (optional, for the origin check, for example `https://oddly.example`).

## Encrypted secrets (Pages Settings > Variables and Secrets, type "Secret")
- `SESSION_SECRET`
- `PAYMENT_OPERATIONS_ENABLED` = `false` (must be exactly `false`; the Admin Console cannot change it)
- `PAYMENT_ENCRYPTION_KEY` (required before any payout details are stored)
- `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (remove after creating the first superadmin)
- `RESEND_API_KEY` (optional; without it, verification codes cannot be delivered)

Never commit secret values to Git. Local values belong in `.dev.vars`, which is gitignored.

- `SESSION_SECRET`
- `PAYMENT_OPERATIONS_ENABLED=false`. Keep `false`. The Admin Console cannot change it.
- `PAYMENT_ENCRYPTION_KEY` (required before any payout details are stored)
- `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (remove after creating the first superadmin)
- `RESEND_API_KEY` and `EMAIL_FROM` (optional; without them, codes cannot be delivered)

Plain variables: none are required. `APP_ORIGIN` is optional for the origin check.

## Migrations
Apply in order with `npx wrangler d1 migrations apply <DATABASE_NAME> --remote`, where `<DATABASE_NAME>` is the name of the D1 database bound as `DB` (not the binding name). Requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in your shell, never committed. Migrations are forward-only. Never reset production. `0001_init.sql` creates the schema; `0002_seed_defaults.sql` inserts categories, system users, and platform settings only.

## First run
1. Deploy, apply migrations, set the secrets above.
2. `POST /api/setup/bootstrap-admin` with the bootstrap credentials creates the first superadmin. This route only works while no superadmin exists.
3. Remove the bootstrap secrets from Pages.

## Payment activation (not active)
Funding and withdrawal flows are implemented behind `PAYMENT_OPERATIONS_ENABLED`. Enabling them requires a separate review of the payment provider, reconciliation procedure, and manual payout workflow. No real money moves while the flag is `false`.

## Deployment status
Not deployed. No Cloudflare resources were created in this session.
