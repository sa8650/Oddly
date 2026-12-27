/**
 * Oddly backend — user-to-user virtual credit transfers.
 *
 * ⚠️  DISABLED BY DEFAULT: transfers are gated behind an explicit legal
 * approval (platform_settings transfers_enabled + env TRANSFERS_ENABLED).
 * No transfer should ever create credits: debits come from the sender's
 * balance and credits land on the recipient's. The fee (if any) is burned.
 *
 * Routes: GET /transfers/status, GET /transfers, POST /transfers
 *         GET /admin/transfers
 */

import { Ctx, now, uuid, getRow, allRows, run, intEnv, paginate, pageEnvelope, clampInt } from "../_lib/core.ts";
import { ApiError, ok, readJson, str, num, cleanText } from "../_lib/http.ts";
import { requireUser } from "../_lib/auth.ts";
import { getSetting, getSettingNumber } from "../_lib/settings.ts";
import { buildLedgerStatements } from "../_lib/ledger.ts";
import { get, post } from "../_lib/router.ts";

const DEFAULT_MAX = 5000;

async function transfersEnabled(env: any): Promise<boolean> {
  const setting = await getSetting(env.DB, "transfers_enabled");
  if (setting !== null) return setting === "true" || setting === "1";
  const envVal = env.TRANSFERS_ENABLED;
  if (envVal !== undefined) return envVal === "true" || envVal === "1" || envVal === "yes";
  return false;
}

async function feeBps(env: any): Promise<number> {
  const v = await getSettingNumber(env.DB, "transfer_fee_bps", 0).catch(() => 0);
  return clampInt(Math.round(v), 0, 1000);
}

async function maxAmount(env: any): Promise<number> {
  const v = await getSettingNumber(env.DB, "transfer_max_amount", DEFAULT_MAX).catch(() => DEFAULT_MAX);
  return clampInt(Math.round(v), 1, 1_000_000);
}

// ── Status (public) ──────────────────────────────────────────────────────────
get("/transfers/status", async (ctx: Ctx) => {
  const enabled = await transfersEnabled(ctx.env);
  const max = await maxAmount(ctx.env);
  const fee = await feeBps(ctx.env);
  return ok({ enabled, maxAmount: max, feeBps: fee });
}, "public");

// ── List transfers ───────────────────────────────────────────────────────────
get("/transfers", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const total = await getRow(
    ctx.env.DB,
    "SELECT COUNT(*) AS n FROM credit_transfers WHERE from_user_id = ? OR to_user_id = ?",
    [u.user_id, u.user_id]
  );
  const rows = await allRows(
    ctx.env.DB,
    `SELECT t.*,
            (SELECT p.username FROM user_profiles p WHERE p.user_id = t.from_user_id) AS from_username,
            (SELECT p.username FROM user_profiles p WHERE p.user_id = t.to_user_id) AS to_username
       FROM credit_transfers t
      WHERE t.from_user_id = ? OR t.to_user_id = ?
      ORDER BY t.created_at DESC LIMIT 50`,
    [u.user_id, u.user_id]
  );
  return ok({ items: rows, total: total?.n || 0 });
}, "user");

// ── Send transfer ────────────────────────────────────────────────────────────
post("/transfers", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  if (!(await transfersEnabled(ctx.env))) {
    throw new ApiError(403, "transfers_disabled", "User-to-user transfers are currently disabled pending legal approval");
  }
  const body = await readJson(ctx.request);
  const toUserId = str(body.toUserId || body.to_user_id, { min: 8, max: 8, field: "toUserId", required: true });
  if (toUserId === u.user_id) throw new ApiError(400, "self_transfer", "You cannot transfer to yourself");
  const amount = num(body.amount, { min: 1, max: await maxAmount(ctx.env), integer: true, field: "amount", required: true });
  const note = cleanText(body.note, 200);
  const idempotencyKey = body.idempotencyKey ? str(body.idempotencyKey, { max: 100 }) : null;

  const me = await getRow(ctx.env.DB, "SELECT user_id, transfers_restricted FROM users WHERE user_id = ?", [u.user_id]);
  if (!me) throw new ApiError(404, "user_not_found", "User not found");
  if (me.transfers_restricted) throw new ApiError(403, "transfers_restricted", "Transfers are restricted for your account");

  const recipient = await getRow(ctx.env.DB, "SELECT user_id, status FROM users WHERE user_id = ? AND status != 'deleted'", [toUserId]);
  if (!recipient) throw new ApiError(404, "recipient_not_found", "Recipient not found");
  if (recipient.status === "suspended") throw new ApiError(403, "recipient_suspended", "Recipient account is suspended");

  // Balance check.
  const balance = await getRow(ctx.env.DB, "SELECT balance FROM user_balances WHERE user_id = ?", [u.user_id]);
  const fee = await feeBps(ctx.env);
  const feeCredits = fee > 0 ? Math.max(1, Math.round((amount * fee) / 10000)) : 0;
  const totalDebit = amount + feeCredits;
  if ((balance?.balance ?? 0) < totalDebit) throw new ApiError(400, "insufficient_funds", "Insufficient credits (including fee)");

  const transferId = uuid();
  const debitTxnId = uuid();
  const creditTxnId = uuid();
  const nowTs = now();

  // Atomic batch: insert transfer row + ledger entries + notifications.
  const stmts: any[] = [];
  stmts.push(
    ctx.env.DB
      .prepare(
        `INSERT INTO credit_transfers (id, from_user_id, to_user_id, amount, fee, status, note, idempotency_key, created_at, txn_id_debit, txn_id_credit)
         VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?)`
      )
      .bind(transferId, u.user_id, toUserId, amount, feeCredits, note || null, idempotencyKey, nowTs, debitTxnId, creditTxnId)
  );
  stmts.push(...buildLedgerStatements(ctx.env.DB, [
    {
      user_id: u.user_id,
      type: "user_transfer",
      amount: -totalDebit,
      description: `Transferred ${amount} credits${feeCredits ? ` (fee ${feeCredits})` : ""} to ${toUserId}`,
      idempotency_key: idempotencyKey ? `${idempotencyKey}:debit` : null,
      metadata: { transfer_id: transferId, to_user_id: toUserId, recipient: toUserId },
    },
    {
      user_id: toUserId,
      type: "user_transfer",
      amount: amount,
      description: `Received ${amount} credits from ${u.user_id}`,
      idempotency_key: idempotencyKey ? `${idempotencyKey}:credit` : null,
      metadata: { transfer_id: transferId, from_user_id: u.user_id, sender: u.user_id },
    },
  ]));
  // Notifications.
  stmts.push(
    ctx.env.DB
      .prepare("INSERT INTO notifications (id, user_id, type, title, body, link, created_at) VALUES (?, ?, 'transfer_received', ?, ?, ?, ?)")
      .bind(uuid(), toUserId, "Transfer received", `You received ${amount} credits from ${u.user_id}`, `/portfolio?tab=transfers`, nowTs)
  );
  stmts.push(
    ctx.env.DB
      .prepare("INSERT INTO notifications (id, user_id, type, title, body, link, created_at) VALUES (?, ?, 'transfer_sent', ?, ?, ?, ?)")
      .bind(uuid(), u.user_id, "Transfer sent", `You sent ${amount} credits to ${toUserId}`, `/portfolio?tab=transfers`, nowTs)
  );

  await ctx.env.DB.batch(stmts);

  const myProfile = await getRow(ctx.env.DB, "SELECT username FROM user_profiles WHERE user_id = ?", [u.user_id]);
  const recipientProfile = await getRow(ctx.env.DB, "SELECT username, display_name FROM user_profiles WHERE user_id = ?", [toUserId]);

  return ok({
    id: transferId,
    amount,
    fee: feeCredits,
    note: note || null,
    fromUser: { user_id: u.user_id, username: myProfile?.username },
    toUser: { user_id: toUserId, username: recipientProfile?.username, display_name: recipientProfile?.display_name },
    status: "completed",
    createdAt: nowTs,
  });
}, "user");

// ── Admin: list all transfers ─────────────────────────────────────────────────
get("/admin/transfers", async (ctx: Ctx) => {
  requireAdminFor(ctx);
  const page = clampInt(parseInt(ctx.url.searchParams.get("page") || "1", 10), 1, 10000);
  const pageSize = clampInt(parseInt(ctx.url.searchParams.get("pageSize") || "20", 10), 1, 50);
  const { page: p, pageSize: ps, offset } = paginate({ page, pageSize, max: 50 });
  const total = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM credit_transfers");
  const rows = await allRows(
    ctx.env.DB,
    `SELECT t.*,
            (SELECT p.username FROM user_profiles p WHERE p.user_id = t.from_user_id) AS from_username,
            (SELECT p.username FROM user_profiles p WHERE p.user_id = t.to_user_id) AS to_username
       FROM credit_transfers t
      ORDER BY t.created_at DESC LIMIT ? OFFSET ?`,
    [ps, offset]
  );
  return ok(pageEnvelope(rows, p, ps, total?.n || 0));
}, "admin");

function requireAdminFor(ctx: Ctx) {
  const roles = ["super_admin", "admin"];
  if (!ctx.user || !roles.includes(ctx.user.role || "")) throw new ApiError(403, "forbidden", "Administrator access required");
  return ctx.user;
}
