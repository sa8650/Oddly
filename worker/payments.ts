import type { Env } from "./env";
import type { SessionUser, AdminContext } from "./db";
import { ledgerMove, notifyStmt, auditStmt, requirePermission, rateLimit } from "./db";
import { HttpError, now, uid, asInt, asString, asEnum, readJson, json, b64url, b64decode, toUnits } from "./lib";

/**
 * Developer activation gate. Read only from the server environment (Cloudflare Pages secret/variable).
 * The Admin Console has no code path that writes this value.
 */
export function paymentsEnabled(env: Env): boolean {
  return env.PAYMENT_OPERATIONS_ENABLED === "true";
}

export function assertPaymentsEnabled(env: Env): void {
  if (!paymentsEnabled(env)) {
    throw new HttpError(423, "Add Money and Withdrawals are not available.", "PAYMENTS_LOCKED");
  }
}

async function aesKey(env: Env): Promise<CryptoKey> {
  const secret = env.PAYMENT_ENCRYPTION_KEY;
  if (!secret) throw new HttpError(503, "Payout encryption is not configured.", "PAYMENTS_MISCONFIGURED");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptPayout(env: Env, plaintext: string): Promise<{ ciphertext: string; iv: string }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), new TextEncoder().encode(plaintext));
  return { ciphertext: b64url(new Uint8Array(ct)), iv: b64url(iv) };
}

export async function decryptPayout(env: Env, ciphertext: string, iv: string): Promise<string> {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64decode(iv) as BufferSource }, await aesKey(env), b64decode(ciphertext) as BufferSource);
  return new TextDecoder().decode(pt);
}

export async function paymentStatus(env: Env): Promise<Response> {
  if (!paymentsEnabled(env)) return json({ enabled: false, methods: [] });
  const rows = await env.DB.prepare("SELECT id, name, kind, instructions, min_units, max_units FROM payment_methods WHERE enabled = 1").all();
  return json({ enabled: true, methods: rows.results ?? [] });
}

export async function createFunding(env: Env, user: SessionUser, body: Record<string, unknown>): Promise<Response> {
  assertPaymentsEnabled(env);
  const db = env.DB;
  const methodId = asString(body.methodId, "Payment method", 1, 64)!;
  const method = await db.prepare("SELECT * FROM payment_methods WHERE id = ? AND kind = 'FUNDING' AND enabled = 1").bind(methodId).first<any>();
  if (!method) throw new HttpError(400, "Choose an available payment method.", "VALIDATION");
  const credits = asInt(body.amountCredits, "Amount", Math.ceil(method.min_units / 100), Math.floor(method.max_units / 100));
  const reference = asString(body.paymentReference, "Payment reference", 3, 120)!;
  const idem = asString(body.idempotencyKey, "Idempotency key", 8, 100)!;
  const evidence = body.evidenceMediaId ? asString(body.evidenceMediaId, "Evidence", 8, 64)! : null;
  if (evidence) {
    const m = await db.prepare("SELECT id FROM media_assets WHERE id = ? AND owner_user_id = ? AND kind = 'payment_evidence'").bind(evidence, user.id).first();
    if (!m) throw new HttpError(400, "Evidence upload not found.", "VALIDATION");
  }
  const dup = await db.prepare("SELECT id, status FROM funding_requests WHERE user_id = ? AND idempotency_key = ?").bind(user.id, idem).first<any>();
  if (dup) return json({ request: dup, replay: true });
  await rateLimit(db, `funding:${user.id}`, 10, 3600);
  const id = uid();
  const at = now();
  await db.prepare(
    `INSERT INTO funding_requests (id, user_id, method_id, amount_units, payment_reference, evidence_media_id, status, idempotency_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`
  ).bind(id, user.id, methodId, toUnits(credits), reference, evidence, idem, at, at).run();
  return json({ request: { id, status: "PENDING", amountUnits: toUnits(credits) } }, 201);
}

export async function listMyFunding(env: Env, user: SessionUser): Promise<Response> {
  assertPaymentsEnabled(env);
  const rows = await env.DB.prepare("SELECT id, method_id, amount_units, payment_reference, status, review_reason, created_at, reviewed_at FROM funding_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").bind(user.id).all();
  return json({ requests: rows.results ?? [] });
}

export async function createWithdrawal(env: Env, user: SessionUser, body: Record<string, unknown>): Promise<Response> {
  assertPaymentsEnabled(env);
  const db = env.DB;
  const methodId = asString(body.methodId, "Payout method", 1, 64)!;
  const method = await db.prepare("SELECT * FROM payment_methods WHERE id = ? AND kind = 'PAYOUT' AND enabled = 1").bind(methodId).first<any>();
  if (!method) throw new HttpError(400, "Choose an available payout method.", "VALIDATION");
  const credits = asInt(body.amountCredits, "Amount", Math.ceil(method.min_units / 100), Math.floor(method.max_units / 100));
  const idem = asString(body.idempotencyKey, "Idempotency key", 8, 100)!;
  const details = body.payoutDetails;
  if (!details || typeof details !== "object" || Array.isArray(details)) throw new HttpError(400, "Payout details are required.", "VALIDATION");
  const plaintext = JSON.stringify(details);
  if (plaintext.length > 2000) throw new HttpError(400, "Payout details are too long.", "VALIDATION");
  const dup = await db.prepare("SELECT id, status FROM withdrawal_requests WHERE user_id = ? AND idempotency_key = ?").bind(user.id, idem).first<any>();
  if (dup) return json({ request: dup, replay: true });
  const amount = toUnits(credits);
  const bal = await db.prepare("SELECT available_units FROM balances WHERE user_id = ?").bind(user.id).first<any>();
  if (!bal || bal.available_units < amount) throw new HttpError(409, "Insufficient available credits.", "INSUFFICIENT_BALANCE");
  await rateLimit(db, `withdraw:${user.id}`, 5, 3600);
  const enc = await encryptPayout(env, plaintext);
  const id = uid();
  const at = now();
  await db.batch([
    db.prepare(
      `INSERT INTO withdrawal_requests (id, user_id, method_id, amount_units, payout_details_ciphertext, payout_details_iv, status, reserve_ledger_id, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)`
    ).bind(id, user.id, methodId, amount, enc.ciphertext, enc.iv, `withdraw-reserve:${id}`, idem, at, at),
    ...ledgerMove(db, { userId: user.id, dAvail: -amount, dRes: amount, type: "WITHDRAWAL_RESERVE", idem: `withdraw-reserve:${id}`, memo: "Withdrawal reserve" }, at),
    notifyStmt(db, user.id, "WITHDRAWAL_STATUS", "Withdrawal requested", `${credits} credits are reserved while your withdrawal is reviewed.`, "/portfolio", at),
  ]);
  return json({ request: { id, status: "PENDING", amountUnits: amount } }, 201);
}

export async function listMyWithdrawals(env: Env, user: SessionUser): Promise<Response> {
  assertPaymentsEnabled(env);
  const rows = await env.DB.prepare("SELECT id, method_id, amount_units, status, payout_reference, review_reason, created_at, paid_at FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").bind(user.id).all();
  return json({ requests: rows.results ?? [] });
}

export async function adminListFunding(env: Env, admin: AdminContext, url: URL): Promise<Response> {
  assertPaymentsEnabled(env);
  requirePermission(admin, "payments.review");
  const status = url.searchParams.get("status") ?? "PENDING";
  const rows = await env.DB.prepare(
    `SELECT f.*, u.public_id, pm.name AS method_name, ma.id AS evidence_id, ma.visibility AS evidence_visibility
     FROM funding_requests f JOIN users u ON u.id = f.user_id JOIN payment_methods pm ON pm.id = f.method_id
     LEFT JOIN media_assets ma ON ma.id = f.evidence_media_id WHERE f.status = ? ORDER BY f.created_at ASC LIMIT 200`
  ).bind(status).all();
  return json({ requests: rows.results ?? [] });
}

export async function adminReviewFunding(env: Env, admin: AdminContext, actor: SessionUser, id: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  assertPaymentsEnabled(env);
  requirePermission(admin, "payments.review");
  const db = env.DB;
  const action = asEnum(body.action, "Action", ["APPROVE", "REJECT"] as const);
  const reason = asString(body.reason, "Reason", 3, 500)!;
  const row = await db.prepare("SELECT * FROM funding_requests WHERE id = ?").bind(id).first<any>();
  if (!row) throw new HttpError(404, "Request not found.", "NOT_FOUND");
  if (row.status !== "PENDING") throw new HttpError(409, "This request has already been processed.", "INVALID_STATE");
  const at = now();
  if (action === "REJECT") {
    await db.batch([
      db.prepare("UPDATE funding_requests SET status = 'REJECTED', review_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'").bind(reason, actor.id, at, at, id),
      notifyStmt(db, row.user_id, "FUNDING_STATUS", "Add Money request rejected", reason, "/portfolio", at),
      auditStmt(db, { actor: actor.id, action: "funding.reject", entityType: "funding_request", entityId: id, reason, ip }, at),
    ]);
    return json({ ok: true, status: "REJECTED" });
  }
  const reference = asString(body.paymentReference, "Payment reference", 3, 120, true) ?? row.payment_reference;
  await db.batch([
    db.prepare("UPDATE funding_requests SET status = 'APPROVED', review_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'").bind(reason, actor.id, at, at, id),
    ...ledgerMove(db, { userId: row.user_id, dAvail: row.amount_units, dRes: 0, type: "FUNDING_CREDIT", idem: `funding:${id}`, memo: "Approved funding", actor: actor.id, creditClass: "CASH" }, at),
    db.prepare("INSERT INTO payment_ledger (id, direction, kind, reference_id, user_id, amount_units, external_reference, idempotency_key, created_by, created_at) VALUES (?, 'IN', 'FUNDING', ?, ?, ?, ?, ?, ?, ?)")
      .bind(uid(), id, row.user_id, row.amount_units, reference, `funding:${id}`, actor.id, at),
    notifyStmt(db, row.user_id, "FUNDING_STATUS", "Add Money approved", "Your funding request was approved and credited.", "/portfolio", at),
    auditStmt(db, { actor: actor.id, action: "funding.approve", entityType: "funding_request", entityId: id, after: { amountUnits: row.amount_units }, reason, ip }, at),
  ]);
  return json({ ok: true, status: "APPROVED" });
}

export async function adminListWithdrawals(env: Env, admin: AdminContext, url: URL): Promise<Response> {
  assertPaymentsEnabled(env);
  requirePermission(admin, "payments.review");
  const status = url.searchParams.get("status") ?? "PENDING";
  const rows = await env.DB.prepare(
    `SELECT w.id, w.user_id, w.method_id, w.amount_units, w.status, w.payout_reference, w.review_reason, w.created_at, w.paid_at, u.public_id, pm.name AS method_name
     FROM withdrawal_requests w JOIN users u ON u.id = w.user_id JOIN payment_methods pm ON pm.id = w.method_id
     WHERE w.status = ? ORDER BY w.created_at ASC LIMIT 200`
  ).bind(status).all();
  return json({ requests: rows.results ?? [] });
}

export async function adminRevealPayout(env: Env, admin: AdminContext, actor: SessionUser, id: string, ip: string): Promise<Response> {
  assertPaymentsEnabled(env);
  requirePermission(admin, "payments.reveal");
  const row = await env.DB.prepare("SELECT payout_details_ciphertext, payout_details_iv FROM withdrawal_requests WHERE id = ?").bind(id).first<any>();
  if (!row) throw new HttpError(404, "Request not found.", "NOT_FOUND");
  await env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, reason, ip, created_at) VALUES (?, ?, 'withdrawal.reveal_payout', 'withdrawal_request', ?, 'Payout details viewed for processing', ?, ?)")
    .bind(uid(), actor.id, id, ip, now())
    .run();
  const plain = await decryptPayout(env, row.payout_details_ciphertext, row.payout_details_iv);
  return json({ payoutDetails: JSON.parse(plain) });
}

export async function adminReviewWithdrawal(env: Env, admin: AdminContext, actor: SessionUser, id: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  assertPaymentsEnabled(env);
  requirePermission(admin, "payments.review");
  const db = env.DB;
  const action = asEnum(body.action, "Action", ["APPROVE", "REJECT", "PROCESSING", "PAID"] as const);
  const reason = asString(body.reason, "Reason", 0, 500, true);
  const row = await db.prepare("SELECT * FROM withdrawal_requests WHERE id = ?").bind(id).first<any>();
  if (!row) throw new HttpError(404, "Request not found.", "NOT_FOUND");
  const at = now();
  const allowed: Record<string, string[]> = {
    APPROVE: ["PENDING"],
    REJECT: ["PENDING", "APPROVED"],
    PROCESSING: ["APPROVED"],
    PAID: ["APPROVED", "PROCESSING"],
  };
  if (!allowed[action].includes(row.status)) throw new HttpError(409, `Cannot ${action.toLowerCase()} a withdrawal that is ${row.status.toLowerCase()}.`, "INVALID_STATE");
  if (action === "APPROVE") {
    await db.batch([
      db.prepare("UPDATE withdrawal_requests SET status = 'APPROVED', reviewed_by = ?, reviewed_at = ?, review_reason = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'").bind(actor.id, at, reason, at, id),
      notifyStmt(db, row.user_id, "WITHDRAWAL_STATUS", "Withdrawal approved", "Your withdrawal was approved and is queued for payout.", "/portfolio", at),
      auditStmt(db, { actor: actor.id, action: "withdrawal.approve", entityType: "withdrawal_request", entityId: id, reason, ip }, at),
    ]);
  } else if (action === "REJECT") {
    await db.batch([
      db.prepare("UPDATE withdrawal_requests SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, review_reason = ?, updated_at = ? WHERE id = ? AND status IN ('PENDING','APPROVED')").bind(actor.id, at, reason, at, id),
      ...ledgerMove(db, { userId: row.user_id, dAvail: row.amount_units, dRes: -row.amount_units, type: "WITHDRAWAL_RELEASE", idem: `withdraw-release:${id}`, memo: "Withdrawal rejected", actor: actor.id }, at),
      notifyStmt(db, row.user_id, "WITHDRAWAL_STATUS", "Withdrawal rejected", `Your reserved credits were released. ${reason ?? ""}`.trim(), "/portfolio", at),
      auditStmt(db, { actor: actor.id, action: "withdrawal.reject", entityType: "withdrawal_request", entityId: id, reason, ip }, at),
    ]);
  } else if (action === "PROCESSING") {
    await db.batch([
      db.prepare("UPDATE withdrawal_requests SET status = 'PROCESSING', updated_at = ? WHERE id = ? AND status = 'APPROVED'").bind(at, id),
      auditStmt(db, { actor: actor.id, action: "withdrawal.processing", entityType: "withdrawal_request", entityId: id, ip }, at),
    ]);
  } else {
    const reference = asString(body.payoutReference, "Payout reference", 3, 120)!;
    await db.batch([
      db.prepare("UPDATE withdrawal_requests SET status = 'PAID', payout_reference = ?, paid_at = ?, reviewed_by = ?, updated_at = ? WHERE id = ? AND status IN ('APPROVED','PROCESSING')").bind(reference, at, actor.id, at, id),
      ...ledgerMove(db, { userId: row.user_id, dAvail: 0, dRes: -row.amount_units, type: "WITHDRAWAL_PAID", idem: `withdraw-paid:${id}`, memo: "Withdrawal paid", actor: actor.id, creditClass: "CASH" }, at),
      db.prepare("INSERT INTO payment_ledger (id, direction, kind, reference_id, user_id, amount_units, external_reference, idempotency_key, created_by, created_at) VALUES (?, 'OUT', 'WITHDRAWAL', ?, ?, ?, ?, ?, ?, ?)")
        .bind(uid(), id, row.user_id, row.amount_units, reference, `withdraw-paid:${id}`, actor.id, at),
      notifyStmt(db, row.user_id, "WITHDRAWAL_STATUS", "Withdrawal paid", `Your payout was sent. Reference: ${reference}`, "/portfolio", at),
      auditStmt(db, { actor: actor.id, action: "withdrawal.paid", entityType: "withdrawal_request", entityId: id, after: { reference }, ip }, at),
    ]);
  }
  return json({ ok: true });
}

export async function adminPaymentMethods(env: Env, admin: AdminContext, actor: SessionUser, req: Request, body: Record<string, unknown>, ip: string): Promise<Response> {
  assertPaymentsEnabled(env);
  requirePermission(admin, "payments.configure");
  const db = env.DB;
  if (req.method === "GET") {
    const rows = await db.prepare("SELECT * FROM payment_methods ORDER BY created_at DESC").all();
    return json({ methods: rows.results ?? [] });
  }
  const name = asString(body.name, "Name", 2, 80)!;
  const kind = asEnum(body.kind, "Kind", ["FUNDING", "PAYOUT"] as const);
  const instructions = asString(body.instructions, "Instructions", 0, 2000, true) ?? "";
  const minUnits = asInt(body.minCredits, "Minimum", 1, 1000000) * 100;
  const maxUnits = asInt(body.maxCredits, "Maximum", 1, 10000000) * 100;
  if (maxUnits < minUnits) throw new HttpError(400, "Maximum must be at least the minimum.", "VALIDATION");
  const id = uid();
  const at = now();
  await db.batch([
    db.prepare("INSERT INTO payment_methods (id, name, kind, instructions, enabled, min_units, max_units, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)")
      .bind(id, name, kind, instructions, minUnits, maxUnits, actor.id, at, at),
    auditStmt(db, { actor: actor.id, action: "payment_method.create", entityType: "payment_method", entityId: id, after: { name, kind }, ip }, at),
  ]);
  return json({ ok: true, id }, 201);
}
