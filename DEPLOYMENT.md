# Deployment

## Pages project
- Build command: `npm run build`. Output directory: `dist`.
- Compatibility date `2024-09-23` and flag `nodejs_compat` are set in Pages Settings, under Functions compatibility.
- The repository has no `wrangler.toml`. Its presence (with `pages_build_output_dir`) switches Pages to Wrangler-managed configuration, which hides Dashboard bindings and variables. Do not add one back for production.

## Bindings (Pages Settings > Bindings, separately for Production and Preview)
- D1 database bound as `DB`.
- R2 bucket bound as `R2`.

## Encrypted secrets (Pages Settings > Variables and Secrets, type "Secret")
Set these separately for Production and Preview.

- `SESSION_SECRET`. Required. At least 32 characters. Signs sessions and OTP codes, and derives the key that encrypts stored integration credentials (the Resend API key). Changing it signs everyone out and makes a saved Resend key unreadable; the administrator must then save the key again in Admin Settings.
- `PAYMENT_OPERATIONS_ENABLED` = `false`. Must be exactly `false`. The Admin Console cannot change it.
- `PAYMENT_ENCRYPTION_KEY`. Required before any payout details are stored.
- `ADMIN_BOOTSTRAP_SECRET`. Required only until the first superadmin exists. Remove it afterwards (see First run).

Never commit secret values to Git. Local values belong in `.dev.vars`, which is gitignored. A template with placeholder values is in `.dev.vars.example`.

## Not required in Cloudflare
- `RESEND_API_KEY` and `EMAIL_FROM` are not environment variables. Enter the Resend API key and sender address in Admin Console > Settings > Email configuration. The key is encrypted with a key derived from `SESSION_SECRET` (HKDF-SHA256, AES-GCM) and stored in the D1 table `integration_credentials`. It is never returned by any API and never stored in `platform_settings`.
- `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` are removed. They are replaced by `ADMIN_BOOTSTRAP_SECRET`.

## Plain variables (optional)
- `APP_ORIGIN` (for the origin check, for example `https://oddly.example`).

## Migrations
Apply in order with `npx wrangler d1 migrations apply <DATABASE_NAME> --remote`, where `<DATABASE_NAME>` is the name of the D1 database bound as `DB` (not the binding name). Requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in your shell, never committed.

- Migrations are forward-only. Never reset production and never edit an applied migration.
- `0001_init.sql` creates the schema. `0002_seed_defaults.sql` inserts categories, system users, and platform settings only.
- `0003_integration_credentials.sql` adds the encrypted credential table. It creates a new table and changes no existing data.
- `0004_appearance_branding.sql` seeds appearance/branding platform settings (`default_theme`, `brand_accent_color`, `site_logo_url`, `site_announcement`). It inserts settings rows only and changes no existing data.

Before applying to production, apply to a copy of the database if one is available, and confirm the migration list with `npx wrangler d1 migrations list <DATABASE_NAME> --remote`.

## First run
1. Deploy, apply migrations (including `0004_appearance_branding.sql`), and set `SESSION_SECRET`, `PAYMENT_ENCRYPTION_KEY`, `PAYMENT_OPERATIONS_ENABLED=false`, and `ADMIN_BOOTSTRAP_SECRET` (Production and Preview).
2. Open `https://<your-site>/admin/setup` — the dedicated first-time administrator setup page.
   - The page asks for the administrator email, a strong password (14+ characters with upper and lower case, a number, and a symbol), the password again, and the `ADMIN_BOOTSTRAP_SECRET`. The secret is validated on the server and is never echoed, logged, or stored.
   - Setup state comes from `GET /api/setup/status` (`needsSetup`), which is true only while no active superadmin exists in D1. If the secret is not configured, the page says so and no form is shown.
   - The same endpoint also works from a trusted terminal with the secret in the `x-admin-bootstrap-secret` header (the body field `bootstrapSecret` is the page equivalent):

   ```
   curl -sS -X POST https://<your-site>/api/setup/bootstrap-admin \
     -H "content-type: application/json" \
     -H "x-oddly-request: 1" \
     -H "x-admin-bootstrap-secret: $ADMIN_BOOTSTRAP_SECRET" \
     -d '{"email":"admin@example.com","password":"<strong password>"}'
   ```

   - Success returns `201`. From then on `/admin/setup` shows "setup complete", and the API returns `404` for every bootstrap attempt, so it cannot create or replace a second superadmin. Concurrent attempts cannot create two superadmins; the losing request removes the account it just created.
   - If the email already belongs to an account, that account's password is kept unchanged, its email is marked verified, and it becomes the superadmin. The `password` field is only used when the account is new.
   - Wrong secret returns `401`. Requests are rate limited to 5 per hour per client IP.
   - Do not put the secret in shell history or chat. Use an environment variable on a trusted machine.
3. Remove `ADMIN_BOOTSTRAP_SECRET` from Pages Settings (Production and Preview) and redeploy or let the next deployment pick it up.
4. Sign in as the superadmin at `/login` (Admin nav appears in the header; `/admin` opens the dashboard). Go to Admin Console > Settings:
   - Email verification: turn ON if new accounts must verify by emailed code before signing in, or OFF to let them sign in immediately (signup then never depends on Resend). The setting is stored in D1 and enforced by the server.
   - Email configuration: save the Resend API key (starts with `re_`), set the sender address (for example `Oddly <noreply@yourdomain.com>`; the domain must be verified in Resend), and click Send test email. Until a key and sender are saved, verification/password-reset emails fail with a clear "Email is not configured" message and a would-be registration is rolled back rather than stranded. Nothing reports a success it did not get.
   - Appearance and branding: site name, logo, accent color, default theme (light/dark/system), and an optional announcement banner.

## Email configuration API (admin only)
All routes require a signed-in administrator with `settings.view` (read) or `settings.edit` (write), and the CSRF header.

- `GET /api/admin/email-config`: status only (`apiKeyConfigured`, `senderAddress`, `configured`, `lastTest`). Never includes the key.
- `PUT /api/admin/email-config/api-key` with `{"apiKey":"re_..."}`: saves or replaces the key.
- `POST /api/admin/email-config/api-key/clear` with `{"confirm":"REMOVE"}`: removes the key.
- `PUT /api/admin/email-config/sender` with `{"senderAddress":"..."}`: changes the sender.
- `POST /api/admin/email-config/test`: sends a test email to the signed-in administrator. Rate limited to 5 per 10 minutes per administrator.

Every change is written to the audit log with the actor, time, and IP. Audit records never contain key values.

## Rotating or revoking the Resend key
- Replace: save a new key in Admin Console. The old encrypted record is overwritten.
- Revoke: use Remove API key in Admin Console, and also revoke the key in the Resend dashboard.

## Payment activation (not active)
Funding and withdrawal flows are implemented behind `PAYMENT_OPERATIONS_ENABLED`. Enabling them requires a separate review of the payment provider, reconciliation procedure, and manual payout workflow. No real money moves while the flag is `false`.

## Deployment status
Not deployed. No Cloudflare resources were created or changed in this session. Cloudflare Dashboard configuration (bindings, secrets) and the first bootstrap have not been performed. Email delivery through Resend has not been verified against the real provider from the build sandbox, which cannot reach `api.resend.com`.
