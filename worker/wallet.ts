import type { Env } from "./env";
import type { SessionUser, AdminContext } from "./db";
import { getSettings, n, b, ledgerMove, notifyStmt, auditStmt, requirePermission, rateLimit } from "./db";
import { HttpError, now, uid, asInt, asString, readJson, json, randomToken, toUnits } from "./lib";

export async function myWallet(env: Env, user: SessionUser): Promise<Response> {
  const db = env.DB;
  const bal = await db.prepare("SELECT available_units, reserved_units FROM balances WHERE user_id = ?").bind(user.id).first<any>();
  const totals = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN amount_units > 0 THEN amount_units ELSE 0 END), 0) AS received,
              COALESCE(SUM(CASE WHEN amount_units < 0 THEN -amount_units ELSE 0 END), 0) AS spent
       FROM ledger WHERE user_id = ?`
    )
    .bind(user.id)
    .first<any>();
  const settings = await getSettings(db);
  return json({
    wallet: {
      availableUnits: bal?.available_units ?? 0,
      reservedUnits: bal?.reserved_units ?? 0,
      totalReceivedUnits: totals?.received ?? 0,
      totalSpentUnits: totals?.spent ?? 0,
      transfersEnabled: b(settings, "transfers_enabled") && !user.transfers_restricted,
      transferMinCredits: n(settings, "transfer_min_credits"),
      transferMaxCredits: n(settings, "transfer_max_credits"),
      paymentOperationsEnabled: env.PAYMENT_OPERATIONS_ENABLED === "true",
    },
  });
}

export async function ledgerHistory(env: Env, userId: string, url: URL): Promise<Response> {
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
  const before = Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER) || Number.MAX_SAFE_INTEGER;
  const rows = await env.DB.prepare(
    `SELECT l.id, l.type, l.amount_units, l.delta_available, l.delta_reserved, l.prev_available, l.new_available,
            l.prev_reserved, l.new_reserved, l.market_id, l.order_id, l.transfer_id, l.memo, l.created_at, m.slug AS market_slug, m.question AS market_question
     FROM ledger l LEFT JOIN markets m ON m.id = l.market_id
     WHERE l.user_id = ? AND l.created_at < ? ORDER BY l.created_at DESC, l.rowid DESC LIMIT ?`
  ).bind(userId, before, limit).all<any>();
  return json({
    entries: (rows.results ?? []).map((r: any) => ({
      id: r.id,
      type: r.type,
      amountUnits: r.amount_units,
      deltaAvailable: r.delta_available,
      deltaReserved: r.delta_reserved,
      previousAvailable: r.prev_available,
      newAvailable: r.new_available,
      previousReserved: r.prev_reserved,
      newReserved: r.new_reserved,
      marketId: r.market_id,
      marketSlug: r.market_slug,
      marketQuestion: r.market_question,
      orderId: r.order_id,
      transferId: r.transfer_id,
      memo: r.memo,
      createdAt: r.created_at,
    })),
    nextBefore: rows.results?.length === limit ? (rows.results as any[])[rows.results.length - 1].created_at : null,
  });
}

export async function transferLookup(env: Env, url: URL): Promise<Response> {
  const pid = url.searchParams.get("publicId") ?? "";
  if (!/^\d{8}$/.test(pid)) throw new HttpError(400, "Enter an 8-digit User ID.", "VALIDATION");
  const u = await env.DB.prepare("SELECT public_id, username, display_name, avatar_media_id FROM users WHERE public_id = ? AND status = 'active'").bind(pid).first<any>();
  if (!u) return json({ recipient: null });
  return json({ recipient: { publicId: u.public_id, username: u.username, displayName: u.display_name, avatarUrl: u.avatar_media_id ? `/api/media/${u.avatar_media_id}` : null } });
}

export async function createTransfer(env: Env, user: SessionUser, body: Record<string, unknown>): Promise<Response> {
  const db = env.DB;
  const settings = await getSettings(db);
  if (!b(settings, "transfers_enabled")) throw new HttpError(403, "Credit transfers are currently disabled.", "TRANSFERS_DISABLED");
  if (user.transfers_restricted) throw new HttpError(403, "Transfers are restricted on this account.", "TRANSFERS_RESTRICTED");
  const pid = asString(body.recipientPublicId, "Recipient User ID", 8, 8)!;
  if (!/^\d{8}$/.test(pid)) throw new HttpError(400, "Recipient User ID must be 8 digits.", "VALIDATION");
  const amountCredits = asInt(body.amountCredits, "Amount", n(settings, "transfer_min_credits"), n(settings, "transfer_max_credits"));
  const memo = asString(body.memo, "Memo", 1, 140, true);
  const idem = asString(body.idempotencyKey, "Idempotency key", 8, 100)!;
  const existing = await db.prepare("SELECT id, receipt_code, amount_units, to_user_id, created_at FROM transfers WHERE from_user_id = ? AND idempotency_key = ?").bind(user.id, idem).first<any>();
  if (existing) return json({ receipt: { id: existing.id, code: existing.receipt_code, amountUnits: existing.amount_units, createdAt: existing.created_at }, replay: true });
  await rateLimit(db, `transfer:${user.id}`, 20, 3600);
  const recipient = await db.prepare("SELECT id, status, public_id FROM users WHERE public_id = ?").bind(pid).first<any>();
  if (!recipient || recipient.status !== "active") throw new HttpError(404, "Recipient not found.", "NOT_FOUND");
  if (recipient.id === user.id) throw new HttpError(400, "You cannot transfer credits to yourself.", "SELF_TRANSFER");
  const amount = toUnits(amountCredits);
  if (user.transfer_limit_units !== null && user.transfer_limit_units !== undefined && amount > user.transfer_limit_units) {
    throw new HttpError(403, "This amount exceeds your transfer limit.", "TRANSFER_LIMIT");
  }
  const day = await db.prepare("SELECT COALESCE(SUM(amount_units), 0) AS total FROM transfers WHERE from_user_id = ? AND created_at >= ?").bind(user.id, now() - 86400e3).first<any>();
  const dailyCap = toUnits(n(settings, "transfer_max_credits")) * 4;
  if ((day?.total ?? 0) + amount > dailyCap) throw new HttpError(403, "Daily transfer limit reached.", "TRANSFER_LIMIT");
  const bal = await db.prepare("SELECT available_units FROM balances WHERE user_id = ?").bind(user.id).first<any>();
  if (!bal || bal.available_units < amount) throw new HttpError(409, "Insufficient available credits.", "INSUFFICIENT_BALANCE");

  const id = uid();
  const at = now();
  const receiptCode = `OD-${randomToken(9).replace(/[^A-Za-z0-9]/g, "").slice(0, 10).toUpperCase()}`;
  try {
    await db.batch([
      db.prepare("INSERT INTO transfers (id, from_user_id, to_user_id, amount_units, status, memo, receipt_code, idempotency_key, created_at) VALUES (?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?)")
        .bind(id, user.id, recipient.id, amount, memo, receiptCode, idem, at),
      ...ledgerMove(db, { userId: user.id, dAvail: -amount, dRes: 0, type: "TRANSFER_OUT", idem: `transfer:${id}:out`, transferId: id, memo, actor: user.id }, at),
      ...ledgerMove(db, { userId: recipient.id, dAvail: amount, dRes: 0, type: "TRANSFER_IN", idem: `transfer:${id}:in`, transferId: id, memo, actor: user.id }, at),
      notifyStmt(db, recipient.id, "TRANSFER_RECEIVED", "Credits received", `${amountCredits} credits were transferred to you.`, "/portfolio", at),
    ]);
  } catch (e) {
    const again = await db.prepare("SELECT id, receipt_code, amount_units, created_at FROM transfers WHERE from_user_id = ? AND idempotency_key = ?").bind(user.id, idem).first<any>();
    if (again) return json({ receipt: { id: again.id, code: again.receipt_code, amountUnits: again.amount_units, createdAt: again.created_at }, replay: true });
    throw e;
  }
  return json({ receipt: { id, code: receiptCode, amountUnits: amount, recipientPublicId: recipient.public_id, memo, createdAt: at } }, 201);
}

export async function myTransfers(env: Env, user: SessionUser): Promise<Response> {
  const rows = await env.DB.prepare(
    `SELECT t.id, t.from_user_id, t.to_user_id, t.amount_units, t.memo, t.receipt_code, t.created_at,
            fu.public_id AS from_pid, tu.public_id AS to_pid
     FROM transfers t JOIN users fu ON fu.id = t.from_user_id JOIN users tu ON tu.id = t.to_user_id
     WHERE t.from_user_id = ? OR t.to_user_id = ? ORDER BY t.created_at DESC LIMIT 200`
  ).bind(user.id, user.id).all<any>();
  return json({
    transfers: (rows.results ?? []).map((r: any) => ({
      id: r.id,
      direction: r.from_user_id === user.id ? "OUT" : "IN",
      counterpartyPublicId: r.from_user_id === user.id ? r.to_pid : r.from_pid,
      amountUnits: r.amount_units,
      memo: r.memo,
      receiptCode: r.receipt_code,
      createdAt: r.created_at,
    })),
  });
}

export async function adminAdjust(env: Env, admin: AdminContext, actor: SessionUser, userId: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "wallet.adjust");
  const db = env.DB;
  const amountCredits = asInt(body.amountCredits, "Amount", -1000000, 1000000);
  if (amountCredits === 0) throw new HttpError(400, "Amount cannot be zero.", "VALIDATION");
  const reason = asString(body.reason, "Reason", 10, 500)!;
  const idem = asString(body.idempotencyKey, "Idempotency key", 8, 100)!;
  const target = await db.prepare("SELECT id FROM users WHERE id = ? AND status <> 'system'").bind(userId).first();
  if (!target) throw new HttpError(404, "User not found.", "NOT_FOUND");
  const amount = toUnits(amountCredits);
  const at = now();
  const type = amountCredits > 0 ? "ADMIN_CREDIT" : "ADMIN_DEBIT";
  const key = `admin-adjust:${idem}`;
  const dup = await db.prepare("SELECT id FROM ledger WHERE idempotency_key = ?").bind(key).first();
  if (dup) return json({ ok: true, replay: true });
  await db.batch([
    ...ledgerMove(db, { userId, dAvail: amount, dRes: 0, type, idem: key, memo: reason, actor: actor.id }, at),
    auditStmt(db, { actor: actor.id, action: "wallet.adjust", entityType: "user", entityId: userId, after: { amountCredits }, reason, ip }, at),
    notifyStmt(db, userId, "WALLET_ADJUSTMENT", "Balance adjusted", `An administrator ${amountCredits > 0 ? "credited" : "debited"} ${Math.abs(amountCredits)} credits. Reason: ${reason}`, "/portfolio", at),
  ]);
  return json({ ok: true });
}

export async function adminGrantPromo(env: Env, admin: AdminContext, actor: SessionUser, userId: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "wallet.promos");
  const db = env.DB;
  const settings = await getSettings(db);
  const credits = asInt(body.amountCredits, "Amount", 1, 1000000);
  const reason = asString(body.reason, "Reason", 10, 500)!;
  const used = await db.prepare("SELECT COALESCE(SUM(amount_units), 0) AS t FROM ledger WHERE type IN ('PROMO_GRANT','SIGNUP_REWARD')").first<any>();
  if ((used?.t ?? 0) + toUnits(credits) > toUnits(n(settings, "promo_max_credits"))) {
    throw new HttpError(409, "This grant would exceed the maximum promotional credits configured.", "PROMO_CAP");
  }
  const at = now();
  const id = uid();
  await db.batch([
    ...ledgerMove(db, { userId, dAvail: toUnits(credits), dRes: 0, type: "PROMO_GRANT", idem: `promo:${id}`, memo: reason, actor: actor.id }, at),
    auditStmt(db, { actor: actor.id, action: "wallet.promo_grant", entityType: "user", entityId: userId, after: { credits }, reason, ip }, at),
  ]);
  return json({ ok: true, grantId: id }, 201);
}

export { readJson };
