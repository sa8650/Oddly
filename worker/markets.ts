import type { Env } from "./env";
import type { SessionUser, AdminContext } from "./db";
import { getSettings, n, b, ledgerMove, notifyStmt, auditStmt, versionGuard, can } from "./db";
import { HttpError, now, uid, asInt, asString, asEnum, readJson, json, randomToken } from "./lib";
import { settle, SettlementPosition } from "./engine/settlement";
import { UNIT } from "./engine/types";
import { cancelMarketOrdersChunk, ESCROW_USER } from "./trading";
import { requirePermission } from "./db";

const PUBLIC_STATUSES = ["OPEN", "PAUSED", "CLOSED", "PENDING_RESOLUTION", "RESOLVED", "CANCELLED", "DISPUTED"];
const RANGES: Record<string, { ms: number; bucket: number }> = {
  "1H": { ms: 3600e3, bucket: 60e3 },
  "6H": { ms: 6 * 3600e3, bucket: 5 * 60e3 },
  "1D": { ms: 86400e3, bucket: 15 * 60e3 },
  "1W": { ms: 7 * 86400e3, bucket: 3600e3 },
  "1M": { ms: 30 * 86400e3, bucket: 6 * 3600e3 },
  ALL: { ms: 0, bucket: 86400e3 },
};

const MARKET_SELECT = `
  SELECT m.*, c.slug AS category_slug, c.name AS category_name,
    (SELECT COUNT(DISTINCT user_id) FROM positions p WHERE p.market_id = m.id) AS participants,
    (SELECT yes_price FROM price_history ph WHERE ph.market_id = m.id AND ph.created_at <= ? ORDER BY ph.created_at DESC LIMIT 1) AS yes_24h_raw,
    (SELECT yes_price FROM price_history ph WHERE ph.market_id = m.id ORDER BY ph.created_at ASC LIMIT 1) AS yes_first,
    (SELECT COALESCE(SUM(t.shares), 0) FROM trades t WHERE t.market_id = m.id AND t.created_at >= ?) AS shares_24h
  FROM markets m LEFT JOIN categories c ON c.id = m.category_id`;

function mediaUrl(id: string | null) {
  return id ? `/api/media/${id}` : null;
}

export function publicMarket(r: any) {
  const yes24 = r.yes_24h_raw ?? r.yes_first ?? null;
  return {
    id: r.id,
    slug: r.slug,
    question: r.question,
    description: r.description,
    status: r.status,
    category: r.category_slug ? { slug: r.category_slug, name: r.category_name } : null,
    closesAt: r.closes_at,
    resolutionCriteria: r.resolution_criteria,
    resolutionSource: r.resolution_source,
    imageUrl: mediaUrl(r.image_media_id),
    bannerUrl: mediaUrl(r.banner_media_id),
    yesPrice: r.last_yes_price,
    noPrice: r.last_yes_price === null ? null : 100 - r.last_yes_price,
    change24h: r.last_yes_price !== null && yes24 !== null ? r.last_yes_price - yes24 : null,
    volumeUnits: r.volume_units,
    shares24h: r.shares_24h ?? 0,
    tradeCount: r.trade_count,
    participants: r.participants ?? 0,
    commentCount: r.comment_count,
    lastTradeAt: r.last_trade_at,
    outcome: r.outcome,
    resolutionExplanation: r.resolution_explanation ?? null,
    resolutionEvidenceUrl: r.resolution_evidence_url ?? null,
    resolvedAt: r.resolved_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    requiresCompliance: !!r.requires_compliance,
    status_: r.status,
  };
}

export async function listMarkets(env: Env, url: URL): Promise<Response> {
  const db = env.DB;
  const tab = url.searchParams.get("tab") ?? "trending";
  const category = url.searchParams.get("category");
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const state = url.searchParams.get("state") ?? "all";
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20));
  const at = now();
  const since24 = at - 86400e3;
  const conds: string[] = [];
  const binds: unknown[] = [];
  if (state === "open") conds.push("m.status = 'OPEN'");
  else if (state === "resolved") conds.push("m.status IN ('RESOLVED','CANCELLED')");
  else conds.push(`m.status IN (${PUBLIC_STATUSES.map(() => "?").join(",")})`), binds.push(...PUBLIC_STATUSES);
  if (category) {
    conds.push("c.slug = ?");
    binds.push(category);
  }
  if (q) {
    conds.push("m.question LIKE ? ESCAPE '\\'");
    binds.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  let order = "m.volume_units DESC, m.created_at DESC";
  if (tab === "latest") order = "m.created_at DESC";
  else if (tab === "closing") {
    conds.push("m.status = 'OPEN' AND m.closes_at > ?");
    binds.push(at);
    order = "m.closes_at ASC";
  } else if (tab === "discussed") order = "m.comment_count DESC, m.volume_units DESC";
  else if (tab === "updated") order = "m.updated_at DESC";
  else if (tab === "trending") order = "shares_24h DESC, m.volume_units DESC";
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const countRow = await db
    .prepare(`SELECT COUNT(*) AS n FROM markets m LEFT JOIN categories c ON c.id = m.category_id ${where}`)
    .bind(...binds)
    .first<{ n: number }>();
  const rows = await db
    .prepare(`${MARKET_SELECT} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(since24, since24, ...binds, limit, (page - 1) * limit)
    .all<any>();
  const total = countRow?.n ?? 0;
  return json({ markets: (rows.results ?? []).map(publicMarket), total, page, pages: Math.max(1, Math.ceil(total / limit)), tab });
}

export async function getMarket(env: Env, slug: string, viewer: SessionUser | null, admin: AdminContext | null): Promise<Response> {
  const at = now();
  const row = await env.DB.prepare(`${MARKET_SELECT} WHERE m.slug = ?`).bind(at - 86400e3, at - 86400e3, slug).first<any>();
  if (!row) throw new HttpError(404, "Market not found.", "NOT_FOUND");
  const hidden = ["DRAFT", "PENDING_APPROVAL"].includes(row.status);
  if (hidden && !(can(admin, "markets.manage") || (viewer && row.created_by === viewer.id))) {
    throw new HttpError(404, "Market not found.", "NOT_FOUND");
  }
  const res = await env.DB.prepare(
    "SELECT outcome, explanation, evidence_url, admin_user_id, created_at FROM resolutions WHERE market_id = ? ORDER BY created_at DESC LIMIT 1"
  ).bind(row.id).first<any>();
  return json({ market: { ...publicMarket(row), resolution: res ? { outcome: res.outcome, explanation: res.explanation, evidenceUrl: res.evidence_url, at: res.created_at } : null } });
}

export async function marketHistory(env: Env, marketId: string, url: URL): Promise<Response> {
  const range = RANGES[url.searchParams.get("range") ?? "1D"] ? (url.searchParams.get("range") ?? "1D") : "1D";
  const cfg = RANGES[range];
  const at = now();
  const since = cfg.ms === 0 ? 0 : at - cfg.ms;
  const db = env.DB;
  const points = await db
    .prepare("SELECT yes_price, no_price, volume_units, created_at FROM price_history WHERE market_id = ? AND created_at >= ? ORDER BY created_at ASC LIMIT 2000")
    .bind(marketId, since)
    .all<any>();
  const prior = await db
    .prepare("SELECT yes_price, no_price, volume_units, created_at FROM price_history WHERE market_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT 1")
    .bind(marketId, since)
    .first<any>();
  const volume = await db
    .prepare("SELECT (created_at / ?) * ? AS t, SUM(shares) AS shares, COUNT(*) AS trades FROM trades WHERE market_id = ? AND created_at >= ? GROUP BY t ORDER BY t ASC LIMIT 2000")
    .bind(cfg.bucket, cfg.bucket, marketId, since)
    .all<any>();
  const series = [...(prior ? [{ ...prior, created_at: since }] : []), ...(points.results ?? [])];
  return json({
    range,
    series: series.map((p: any) => ({ t: p.created_at, yes: p.yes_price, no: p.no_price, volume: p.volume_units })),
    volume: (volume.results ?? []).map((v: any) => ({ t: v.t, shares: v.shares, trades: v.trades })),
  });
}

// ---------- Admin market management ----------

async function categoryBySlug(db: D1Database, slug: string) {
  const c = await db.prepare("SELECT id, slug, name, enabled, publish_restricted, requires_compliance FROM categories WHERE slug = ?").bind(slug).first<any>();
  if (!c || !c.enabled) throw new HttpError(400, "Choose an enabled category.", "VALIDATION");
  return c;
}

function slugify(q: string): string {
  return q.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "market";
}

export async function createMarket(env: Env, admin: AdminContext, actor: SessionUser, body: Record<string, unknown>, ip: string): Promise<Response> {
  const db = env.DB;
  requirePermission(admin, "markets.manage");
  const question = asString(body.question, "Question", 10, 240)!;
  const description = asString(body.description, "Description", 0, 5000, true) ?? "";
  const criteria = asString(body.resolutionCriteria, "Resolution criteria", 10, 5000)!;
  const source = asString(body.resolutionSource, "Resolution source", 3, 1000)!;
  const closesAt = asInt(body.closesAt, "Closing time", now() + 60_000, now() + 3 * 365 * 86400e3);
  const cat = await categoryBySlug(db, asString(body.categorySlug, "Category", 2, 60)!);
  if (cat.publish_restricted && admin.role !== "superadmin") {
    throw new HttpError(403, "This category requires a superadmin to publish.", "CATEGORY_RESTRICTED");
  }
  const settings = await getSettings(db);
  const imageMediaId =
    body.imageMediaId === undefined || body.imageMediaId === null || body.imageMediaId === ""
      ? null
      : await mediaFor(db, String(body.imageMediaId), "market_image");
  const bannerMediaId =
    body.bannerMediaId === undefined || body.bannerMediaId === null || body.bannerMediaId === ""
      ? null
      : await mediaFor(db, String(body.bannerMediaId), "market_banner");
  const id = uid();
  const slug = `${slugify(question)}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6)}`;
  const at = now();
  const submit = body.submit === true;
  const status = submit ? "PENDING_APPROVAL" : "DRAFT";
  const statements = [
    db
      .prepare(
        `INSERT INTO markets (id, slug, question, description, category_id, status, resolution_criteria, resolution_source,
          closes_at, requires_compliance, created_by, created_at, updated_at, image_media_id, banner_media_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, slug, question, description, cat.id, status, criteria, source, closesAt, cat.requires_compliance, actor.id, at, at, imageMediaId, bannerMediaId),
    auditStmt(db, { actor: actor.id, action: "market.create", entityType: "market", entityId: id, after: { question, status, category: cat.slug }, ip }, at),
  ];
  if (b(settings, "market_approval_required") === false && submit) {
    throw new HttpError(400, "Direct publishing is not enabled.", "VALIDATION");
  }
  await db.batch(statements);
  return json({ ok: true, market: { id, slug, status } }, 201);
}

export async function updateMarket(env: Env, admin: AdminContext, marketId: string, body: Record<string, unknown>, ip: string, actor: string): Promise<Response> {
  const db = env.DB;
  requirePermission(admin, "markets.manage");
  const m = await db.prepare("SELECT * FROM markets WHERE id = ?").bind(marketId).first<any>();
  if (!m) throw new HttpError(404, "Market not found.", "NOT_FOUND");
  if (["RESOLVED", "CANCELLED", "PENDING_RESOLUTION"].includes(m.status)) {
    throw new HttpError(409, "Settled or resolving markets cannot be edited.", "MARKET_LOCKED");
  }
  const updates: Record<string, unknown> = {};
  if (body.description !== undefined) updates.description = asString(body.description, "Description", 0, 5000, true) ?? "";
  if (body.resolutionCriteria !== undefined) updates.resolution_criteria = asString(body.resolutionCriteria, "Resolution criteria", 10, 5000);
  if (body.resolutionSource !== undefined) updates.resolution_source = asString(body.resolutionSource, "Resolution source", 3, 1000);
  if (body.closesAt !== undefined) updates.closes_at = asInt(body.closesAt, "Closing time", now() + 60_000, now() + 3 * 365 * 86400e3);
  if (body.imageMediaId !== undefined) updates.image_media_id = body.imageMediaId === null ? null : await mediaFor(db, String(body.imageMediaId), "market_image");
  if (body.bannerMediaId !== undefined) updates.banner_media_id = body.bannerMediaId === null ? null : await mediaFor(db, String(body.bannerMediaId), "market_banner");
  if (body.categorySlug !== undefined) {
    const cat = await categoryBySlug(db, String(body.categorySlug));
    if (cat.publish_restricted && admin.role !== "superadmin") throw new HttpError(403, "This category requires a superadmin.", "CATEGORY_RESTRICTED");
    updates.category_id = cat.id;
    updates.requires_compliance = cat.requires_compliance;
  }
  const keys = Object.keys(updates);
  if (keys.length === 0) return json({ ok: true });
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  const at = now();
  await db.batch([
    db.prepare(`UPDATE markets SET ${sets}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => updates[k] as any), at, marketId),
    auditStmt(db, { actor, action: "market.update", entityType: "market", entityId: marketId, before: { status: m.status }, after: updates, ip }, at),
  ]);
  return json({ ok: true });
}

async function mediaFor(db: D1Database, id: string, kind: string): Promise<string> {
  const m = await db.prepare("SELECT id FROM media_assets WHERE id = ? AND kind = ?").bind(id, kind).first<{ id: string }>();
  if (!m) throw new HttpError(400, "Media upload not found.", "VALIDATION");
  return m.id;
}

const TRANSITIONS: Record<string, { from: string[]; to: string }> = {
  SUBMIT: { from: ["DRAFT"], to: "PENDING_APPROVAL" },
  APPROVE: { from: ["PENDING_APPROVAL"], to: "OPEN" },
  REJECT: { from: ["PENDING_APPROVAL"], to: "DRAFT" },
  PAUSE: { from: ["OPEN"], to: "PAUSED" },
  UNPAUSE: { from: ["PAUSED"], to: "OPEN" },
  CLOSE: { from: ["OPEN", "PAUSED"], to: "CLOSED" },
  CANCEL: { from: ["DRAFT", "PENDING_APPROVAL"], to: "CANCELLED" },
};

export async function transitionMarket(env: Env, admin: AdminContext, actor: SessionUser, marketId: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  const db = env.DB;
  const action = asEnum(body.action, "Action", Object.keys(TRANSITIONS) as any);
  const reason = asString(body.reason, "Reason", 0, 500, true);
  const m = await db.prepare("SELECT * FROM markets WHERE id = ?").bind(marketId).first<any>();
  if (!m) throw new HttpError(404, "Market not found.", "NOT_FOUND");
  const t = TRANSITIONS[action];
  if (!t.from.includes(m.status)) throw new HttpError(409, `Cannot ${action.toLowerCase()} a market that is ${m.status.toLowerCase()}.`, "INVALID_TRANSITION");
  const need = action === "APPROVE" || action === "REJECT" ? "markets.approve" : "markets.manage";
  requirePermission(admin, need);
  const at = now();
  const settings = await getSettings(db);
  if (action === "APPROVE") {
    if (b(settings, "market_approval_required") && m.created_by === actor.id && admin.role !== "superadmin") {
      throw new HttpError(403, "Another administrator must approve this market.", "SEPARATION_OF_DUTIES");
    }
    if (m.requires_compliance && !m.compliance_reviewed_by) {
      throw new HttpError(409, "Compliance review is required before this market can be published.", "COMPLIANCE_REQUIRED");
    }
    if (m.closes_at <= at) throw new HttpError(409, "Closing time has already passed.", "VALIDATION");
    await db.batch([
      db.prepare("UPDATE markets SET status = 'OPEN', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING_APPROVAL'").bind(actor.id, at, at, marketId),
      auditStmt(db, { actor: actor.id, action: "market.approve", entityType: "market", entityId: marketId, before: { status: m.status }, after: { status: "OPEN" }, ip }, at),
      notifyStmt(db, m.created_by ?? actor.id, "MARKET_APPROVED", "Market approved", `"${m.question}" is now open for trading.`, `/markets/${m.slug}`, at),
    ]);
    return json({ ok: true, status: "OPEN" });
  }
  await db.batch([
    db.prepare("UPDATE markets SET status = ?, rejected_reason = CASE WHEN ? = 'REJECT' THEN ? ELSE rejected_reason END, updated_at = ? WHERE id = ? AND status = ?").bind(t.to, action, reason, at, marketId, m.status),
    auditStmt(db, { actor: actor.id, action: `market.${action.toLowerCase()}`, entityType: "market", entityId: marketId, before: { status: m.status }, after: { status: t.to }, reason, ip }, at),
  ]);
  return json({ ok: true, status: t.to });
}

export async function complianceReview(env: Env, admin: AdminContext, actor: SessionUser, marketId: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "markets.approve");
  if (admin.role !== "superadmin") throw new HttpError(403, "Compliance review requires a superadmin.", "FORBIDDEN");
  const note = asString(body.note, "Note", 3, 500)!;
  const at = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE markets SET compliance_reviewed_by = ?, updated_at = ? WHERE id = ?").bind(actor.id, at, marketId),
    auditStmt(env.DB, { actor: actor.id, action: "market.compliance_review", entityType: "market", entityId: marketId, reason: note, ip }, at),
  ]);
  return json({ ok: true });
}

/** Records a resolution decision. Settlement is executed by settleMarketStep. */
export async function resolveMarket(env: Env, admin: AdminContext, actor: SessionUser, marketId: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  const db = env.DB;
  requirePermission(admin, "markets.resolve");
  const outcome = asEnum(body.outcome, "Outcome", ["YES", "NO", "CANCELLED"] as const);
  const explanation = asString(body.explanation, "Explanation", 10, 5000)!;
  const evidenceUrl = asString(body.evidenceUrl, "Evidence URL", 8, 1000, true);
  if (evidenceUrl && !/^https:\/\//.test(evidenceUrl)) throw new HttpError(400, "Evidence URL must use https.", "VALIDATION");
  const evidenceMediaId = body.evidenceMediaId ? await mediaFor(db, String(body.evidenceMediaId), "comment_attachment").catch(() => null) : null;
  if (!evidenceUrl && !evidenceMediaId) throw new HttpError(400, "Resolution evidence (URL or uploaded file) is required.", "EVIDENCE_REQUIRED");
  const m = await db.prepare("SELECT id, status, slug, question FROM markets WHERE id = ?").bind(marketId).first<any>();
  if (!m) throw new HttpError(404, "Market not found.", "NOT_FOUND");
  if (!["OPEN", "PAUSED", "CLOSED"].includes(m.status)) throw new HttpError(409, "Only open, paused or closed markets can be resolved.", "INVALID_TRANSITION");
  const at = now();
  await db.batch([
    db.prepare("UPDATE markets SET status = 'PENDING_RESOLUTION', outcome = ?, resolution_explanation = ?, resolution_evidence_url = ?, resolved_by = ?, resolved_at = ?, updated_at = ? WHERE id = ? AND status IN ('OPEN','PAUSED','CLOSED')")
      .bind(outcome, explanation, evidenceUrl, actor.id, at, at, marketId),
    db.prepare("INSERT INTO resolutions (id, market_id, outcome, explanation, evidence_url, evidence_media_id, admin_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(uid(), marketId, outcome, explanation, evidenceUrl, evidenceMediaId, actor.id, at),
    auditStmt(db, { actor: actor.id, action: "market.resolve", entityType: "market", entityId: marketId, after: { outcome }, reason: explanation, ip }, at),
  ]);
  return json({ ok: true, status: "PENDING_RESOLUTION", next: "Run settlement until it reports complete." });
}

const CANCEL_CHUNK = 20;
const SETTLE_CHUNK = 12;

/** Idempotent settlement step. Each call cancels open orders and settles up to SETTLE_CHUNK positions. */
export async function settleMarketStep(env: Env, admin: AdminContext, actor: SessionUser, marketId: string, ip: string): Promise<Response> {
  const db = env.DB;
  requirePermission(admin, "markets.resolve");
  const m = await db.prepare("SELECT id, status, outcome, slug, question, book_version FROM markets WHERE id = ?").bind(marketId).first<any>();
  if (!m) throw new HttpError(404, "Market not found.", "NOT_FOUND");
  if (m.status === "RESOLVED") return json({ ok: true, status: "RESOLVED", complete: true, alreadySettled: true });
  if (m.status !== "PENDING_RESOLUTION") throw new HttpError(409, "Market must be resolved before settlement.", "INVALID_TRANSITION");

  const existing = await db.prepare("SELECT id, status FROM settlements WHERE market_id = ?").bind(marketId).first<any>();
  if (!existing) {
    await db.prepare("INSERT INTO settlements (id, market_id, outcome, status, performed_by, created_at) VALUES (?, ?, ?, 'IN_PROGRESS', ?, ?)")
      .bind(uid(), marketId, m.outcome, actor.id, now())
      .run();
  }

  const cancelled = await cancelMarketOrdersChunk(db, marketId, "Market resolved", CANCEL_CHUNK);
  if (cancelled > 0) {
    return json({ ok: true, status: "PENDING_RESOLUTION", complete: false, ordersCancelled: cancelled });
  }

  const outcome = m.outcome as "YES" | "NO" | "CANCELLED";
  const rows = await db
    .prepare("SELECT user_id, outcome, shares, cost_units, reserved_shares FROM positions WHERE market_id = ? AND shares > 0 ORDER BY user_id, outcome LIMIT ?")
    .bind(marketId, SETTLE_CHUNK)
    .all<any>();
  const list = rows.results ?? [];
  if (list.length === 0) {
    const totals = await db.prepare("SELECT COALESCE(SUM(amount_units),0) AS t, COUNT(*) AS c FROM ledger WHERE market_id = ? AND type IN ('SETTLEMENT_PAYOUT','SETTLEMENT_REFUND')").bind(marketId).first<any>();
    const at = now();
    await db.batch([
      db.prepare("UPDATE settlements SET status = 'COMPLETED', completed_at = ?, total_payout_units = ?, positions_settled = ? WHERE market_id = ?")
        .bind(at, totals?.t ?? 0, totals?.c ?? 0, marketId),
      db.prepare("UPDATE markets SET status = 'RESOLVED', settled_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING_RESOLUTION'").bind(at, at, marketId),
      auditStmt(db, { actor: actor.id, action: "market.settled", entityType: "market", entityId: marketId, after: { outcome }, ip }, at),
    ]);
    return json({ ok: true, status: "RESOLVED", complete: true });
  }

  const positions: SettlementPosition[] = list.map((r: any) => ({ userId: r.user_id, outcome: r.outcome, shares: r.shares, costUnits: r.cost_units }));
  const results = settle(positions, outcome);
  const at = now();
  const batch: D1PreparedStatement[] = [];
  let payoutSum = 0;
  for (const e of results) {
    const key = `${marketId}:${e.userId}:${e.outcome}`;
    if (e.payoutUnits > 0) {
      payoutSum += e.payoutUnits;
      const type = outcome === "CANCELLED" ? "SETTLEMENT_REFUND" : "SETTLEMENT_PAYOUT";
      batch.push(...ledgerMove(db, { userId: e.userId, dAvail: e.payoutUnits, dRes: 0, type, idem: `settle:${key}`, marketId, memo: `Settlement ${outcome}` }, at));
      batch.push(...ledgerMove(db, { userId: ESCROW_USER, dAvail: -e.payoutUnits, dRes: 0, type, idem: `settle-escrow:${key}`, marketId, memo: `Settlement ${outcome}` }, at));
      batch.push(notifyStmt(db, e.userId, "MARKET_RESOLVED", "Market resolved", `"${m.question}" resolved ${outcome}. ${e.payoutUnits / UNIT} credits were credited.`, `/markets/${m.slug}`, at));
    }
    batch.push(
      db.prepare("UPDATE positions SET shares = 0, reserved_shares = 0, cost_units = 0, realized_units = realized_units + ?, settled_at = ?, updated_at = ? WHERE user_id = ? AND market_id = ? AND outcome = ?")
        .bind(e.realizedUnits, at, at, e.userId, marketId, e.outcome)
    );
  }
  batch.push(
    db.prepare("UPDATE settlements SET total_payout_units = total_payout_units + ?, positions_settled = positions_settled + ? WHERE market_id = ?")
      .bind(payoutSum, results.length, marketId)
  );
  await db.batch(batch);
  return json({ ok: true, status: "PENDING_RESOLUTION", complete: false, positionsSettled: results.length });
}

export async function listAdminMarkets(env: Env, admin: AdminContext, url: URL): Promise<Response> {
  requirePermission(admin, "markets.manage");
  const status = url.searchParams.get("status");
  const at = now();
  const where = status ? "WHERE m.status = ?" : "";
  const binds: unknown[] = status ? [status] : [];
  const rows = await env.DB.prepare(`${MARKET_SELECT} ${where} ORDER BY m.updated_at DESC LIMIT 200`).bind(at - 86400e3, at - 86400e3, ...binds).all<any>();
  return json({ markets: (rows.results ?? []).map((r: any) => ({ ...publicMarket(r), createdBy: r.created_by, approvedBy: r.approved_by, rejectedReason: r.rejected_reason, bookVersion: r.book_version })) });
}

export async function adminMarketTrades(env: Env, admin: AdminContext, marketId: string): Promise<Response> {
  requirePermission(admin, "markets.manage");
  const rows = await env.DB.prepare(
    "SELECT id, yes_price, shares, pair_type, taker_user_id, maker_user_id, taker_order_id, maker_order_id, created_at FROM trades WHERE market_id = ? ORDER BY created_at DESC LIMIT 200"
  ).bind(marketId).all();
  return json({ trades: rows.results ?? [] });
}

export { PUBLIC_STATUSES, versionGuard };
