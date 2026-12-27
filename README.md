# Oddly

Prediction-market platform: binary YES/NO markets, a central limit order book, integer Credits, and a Cloudflare Pages + D1 + R2 deployment.

## Layout
- `src/` React app (Vite, Tailwind). Pages: markets, market detail, portfolio, account, notifications, admin console, legal, payments (locked).
- `functions/api/[[route]].ts` Pages Function that forwards `/api/*` to `worker/api.ts`.
- `worker/` backend: auth, users, trading (order book), markets, wallet (ledger/transfers), social, media (R2), payments (locked), admin.
- `worker/engine/` pure matching and settlement logic with tests.
- `migrations/` forward-only SQL. No comments inside SQL files.
- `scripts/local-server.ts` local verification harness (not deployed).
- `docs/screenshots/` desktop, tablet, and mobile renders.

## Local development.
```
npm install
npm run typecheck
npm test
npm run build
PORT=8788 ADMIN_BOOTSTRAP_SECRET=<local-only-random-value> npx tsx scripts/local-server.ts
```
The harness serves `dist/`, applies every migration in `migrations/` to `.local/oddly.db` (tracked in `d1_migrations`), and writes outbound emails to `.local/outbox.log` instead of calling Resend. It is for verification only.

Local setup: copy `.dev.vars.example` to `.dev.vars` and replace the placeholder values. Set `ADMIN_BOOTSTRAP_SECRET` in the shell for the harness, then create the first superadmin with the request shown in `DEPLOYMENT.md`. Save a Resend key and sender in Admin Console > Settings > Email configuration; the harness then records the verification codes it would have sent.

Credits are stored as integer units (1 Credit = 100 units). Prices are whole cents from 1 to 99.

See `DEPLOYMENT.md` for bindings, secrets, and migrations, and `TESTING.md` for what has been verified.
