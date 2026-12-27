import type { Env } from "./env";
import type { SessionUser, AdminContext } from "./db";
import { getSettings, n, b, notifyStmt, auditStmt, requirePermission, rateLimit } from "./db";
import { HttpError, now, uid, asInt, asString, asEnum, readJson, json, clientIp } from "./lib";

export async function listComments(env: Env, marketId: string, url: URL, viewer: SessionUser | null, admin: AdminContext | null): Promise<Response> {
  const sort = url.searchParams.get("sort") === "top" ? "top" : "new";
  const order = sort === "top" ? "c.like_count DESC, c.created_at DESC" : "c.created_at DESC";
  const includeHidden = !!admin && admin.permissions.has("comments.moderate");
  const statusCond = includeHidden ? "c.status <> 'REMOVED'" : "c.status = 'VISIBLE'";
  const rows = await env.DB.prepare(
    `SELECT c.id, c.parent_id, c.body, c.status, c.like_count, c.reply_count, c.report_count, c.created_at, c.user_id,
            u.public_id, u.username, u.display_name, u.avatar_media_id,
            ${viewer ? "EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id = c.id AND cl.user_id = ?)" : "0"} AS liked
     FROM comments c JOIN users u ON u.id = c.user_id
     WHERE c.market_id = ? AND ${statusCond}
     ORDER BY ${order} LIMIT 300`
  ).bind(...(viewer ? [viewer.id, marketId] : [marketId])).all<any>();
  return json({
    comments: (rows.results ?? []).map((r: any) => ({
      id: r.id,
      parentId: r.parent_id,
      body: r.status === "HIDDEN" && !includeHidden ? "" : r.body,
      hidden: r.status === "HIDDEN",
      likeCount: r.like_count,
      replyCount: r.reply_count,
      createdAt: r.created_at,
      mine: viewer?.id === r.user_id,
      liked: !!r.liked,
      author: { publicId: r.public_id, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_media_id ? `/api/media/${r.avatar_media_id}` : null },
      reported: includeHidden ? r.report_count : undefined,
    })),
    sort,
  });
}

export async function createComment(env: Env, user: SessionUser, marketId: string, body: Record<string, unknown>): Promise<Response> {
  const db = env.DB;
  const settings = await getSettings(db);
  if (!b(settings, "comments_enabled")) throw new HttpError(403, "Comments are disabled.", "COMMENTS_DISABLED");
  const text = asString(body.body, "Comment", 1, 2000)!;
  const parentId = body.parentId ? asString(body.parentId, "Parent", 8, 64)! : null;
  const market = await db.prepare("SELECT id, status, slug, question FROM markets WHERE id = ?").bind(marketId).first<any>();
  if (!market || !["OPEN", "PAUSED", "CLOSED", "PENDING_RESOLUTION", "RESOLVED", "CANCELLED", "DISPUTED"].includes(market.status)) {
    throw new HttpError(404, "Market not found.", "NOT_FOUND");
  }
  await rateLimit(db, `comment:${user.id}`, n(settings, "comment_rate_limit_per_hour"), 3600);
  const links = (text.match(/https?:\/\//g) ?? []).length;
  if (links > 3) throw new HttpError(400, "Too many links in one comment.", "SPAM");
  const dupe = await db.prepare("SELECT 1 FROM comments WHERE user_id = ? AND body = ? AND created_at > ?").bind(user.id, text, now() - 300000).first();
  if (dupe) throw new HttpError(409, "You already posted that comment recently.", "DUPLICATE");
  let parent: any = null;
  if (parentId) {
    parent = await db.prepare("SELECT id, user_id, status FROM comments WHERE id = ? AND market_id = ?").bind(parentId, marketId).first<any>();
    if (!parent || parent.status !== "VISIBLE") throw new HttpError(400, "That comment cannot be replied to.", "VALIDATION");
  }
  const id = uid();
  const at = now();
  const stmts = [
    db.prepare("INSERT INTO comments (id, market_id, user_id, parent_id, body, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'VISIBLE', ?, ?)")
      .bind(id, marketId, user.id, parentId, text, at, at),
    db.prepare("UPDATE markets SET comment_count = comment_count + 1 WHERE id = ?").bind(marketId),
  ];
  if (parent) {
    stmts.push(db.prepare("UPDATE comments SET reply_count = reply_count + 1 WHERE id = ?").bind(parentId));
    if (parent.user_id !== user.id) {
      stmts.push(notifyStmt(db, parent.user_id, "COMMENT_REPLY", "New reply to your comment", text.slice(0, 120), `/markets/${market.slug}#comments`, at));
    }
  }
  await db.batch(stmts);
  return json({ comment: { id, parentId, body: text, createdAt: at } }, 201);
}

export async function editComment(env: Env, user: SessionUser, commentId: string, body: Record<string, unknown>): Promise<Response> {
  const text = asString(body.body, "Comment", 1, 2000)!;
  const row = await env.DB.prepare("SELECT user_id, status FROM comments WHERE id = ?").bind(commentId).first<any>();
  if (!row || row.user_id !== user.id || row.status !== "VISIBLE") throw new HttpError(404, "Comment not found.", "NOT_FOUND");
  await env.DB.prepare("UPDATE comments SET body = ?, updated_at = ? WHERE id = ?").bind(text, now(), commentId).run();
  return json({ ok: true });
}

export async function deleteOwnComment(env: Env, user: SessionUser, commentId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT user_id, market_id, status FROM comments WHERE id = ?").bind(commentId).first<any>();
  if (!row || row.user_id !== user.id || row.status === "REMOVED") throw new HttpError(404, "Comment not found.", "NOT_FOUND");
  await env.DB.batch([
    env.DB.prepare("UPDATE comments SET status = 'REMOVED', body = '[removed by author]', updated_at = ? WHERE id = ?").bind(now(), commentId),
    env.DB.prepare("UPDATE markets SET comment_count = MAX(0, comment_count - 1) WHERE id = ?").bind(row.market_id),
  ]);
  return json({ ok: true });
}

export async function toggleLike(env: Env, user: SessionUser, commentId: string): Promise<Response> {
  const db = env.DB;
  const row = await db.prepare("SELECT id, user_id, status FROM comments WHERE id = ?").bind(commentId).first<any>();
  if (!row || row.status !== "VISIBLE") throw new HttpError(404, "Comment not found.", "NOT_FOUND");
  await rateLimit(db, `like:${user.id}`, 300, 3600);
  const existing = await db.prepare("SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ?").bind(commentId, user.id).first();
  const at = now();
  if (existing) {
    await db.batch([
      db.prepare("DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?").bind(commentId, user.id),
      db.prepare("UPDATE comments SET like_count = (SELECT COUNT(*) FROM comment_likes WHERE comment_id = ?) WHERE id = ?").bind(commentId, commentId),
    ]);
    return json({ liked: false });
  }
  const stmts = [
    db.prepare("INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)").bind(commentId, user.id, at),
    db.prepare("UPDATE comments SET like_count = (SELECT COUNT(*) FROM comment_likes WHERE comment_id = ?) WHERE id = ?").bind(commentId, commentId),
  ];
  if (row.user_id !== user.id) stmts.push(notifyStmt(db, row.user_id, "COMMENT_LIKE", "Someone liked your comment", "A comment you posted received a like.", null, at));
  await db.batch(stmts);
  return json({ liked: true });
}

export async function reportComment(env: Env, user: SessionUser, commentId: string, body: Record<string, unknown>): Promise<Response> {
  const db = env.DB;
  const reason = asString(body.reason, "Reason", 3, 500)!;
  const row = await db.prepare("SELECT id, user_id FROM comments WHERE id = ? AND status = 'VISIBLE'").bind(commentId).first<any>();
  if (!row) throw new HttpError(404, "Comment not found.", "NOT_FOUND");
  if (row.user_id === user.id) throw new HttpError(400, "You cannot report your own comment.", "VALIDATION");
  const existing = await db.prepare("SELECT 1 FROM comment_reports WHERE comment_id = ? AND reporter_id = ?").bind(commentId, user.id).first();
  if (existing) throw new HttpError(409, "You have already reported this comment.", "DUPLICATE");
  await db.batch([
    db.prepare("INSERT INTO comment_reports (id, comment_id, reporter_id, reason, status, created_at) VALUES (?, ?, ?, ?, 'OPEN', ?)").bind(uid(), commentId, user.id, reason, now()),
    db.prepare("UPDATE comments SET report_count = report_count + 1 WHERE id = ?").bind(commentId),
  ]);
  return json({ ok: true, message: "Thanks. Moderators will review this report." }, 201);
}

export async function listReports(env: Env, admin: AdminContext): Promise<Response> {
  requirePermission(admin, "comments.moderate");
  const rows = await env.DB.prepare(
    `SELECT r.id, r.reason, r.status, r.created_at, c.id AS comment_id, c.body, c.status AS comment_status, c.market_id, m.slug, m.question, c.user_id AS author_id, u.public_id AS author_public_id
     FROM comment_reports r JOIN comments c ON c.id = r.comment_id JOIN markets m ON m.id = c.market_id JOIN users u ON u.id = c.user_id
     WHERE r.status = 'OPEN' ORDER BY r.created_at ASC LIMIT 200`
  ).all();
  return json({ reports: rows.results ?? [] });
}

export async function moderateComment(env: Env, admin: AdminContext, actor: SessionUser, commentId: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "comments.moderate");
  const db = env.DB;
  const action = asEnum(body.action, "Action", ["HIDE", "REMOVE", "RESTORE"] as const);
  const reason = asString(body.reason, "Reason", 3, 500)!;
  const row = await db.prepare("SELECT id, user_id, market_id, status FROM comments WHERE id = ?").bind(commentId).first<any>();
  if (!row) throw new HttpError(404, "Comment not found.", "NOT_FOUND");
  const next = action === "HIDE" ? "HIDDEN" : action === "REMOVE" ? "REMOVED" : "VISIBLE";
  const at = now();
  const stmts = [
    db.prepare("UPDATE comments SET status = ?, updated_at = ? WHERE id = ?").bind(next, at, commentId),
    db.prepare("UPDATE comment_reports SET status = 'ACTIONED', handled_by = ?, handled_at = ? WHERE comment_id = ? AND status = 'OPEN'").bind(actor.id, at, commentId),
    auditStmt(db, { actor: actor.id, action: `comment.${action.toLowerCase()}`, entityType: "comment", entityId: commentId, before: { status: row.status }, after: { status: next }, reason, ip }, at),
    notifyStmt(db, row.user_id, "MODERATION", "A comment was moderated", `One of your comments was ${action === "RESTORE" ? "restored" : action === "HIDE" ? "hidden" : "removed"} by a moderator. Reason: ${reason}`, null, at),
  ];
  if (action === "REMOVE" && row.status !== "REMOVED") {
    stmts.push(db.prepare("UPDATE markets SET comment_count = MAX(0, comment_count - 1) WHERE id = ?").bind(row.market_id));
  }
  await db.batch(stmts);
  return json({ ok: true });
}

export async function dismissReport(env: Env, admin: AdminContext, actor: SessionUser, reportId: string, ip: string): Promise<Response> {
  requirePermission(admin, "comments.moderate");
  const at = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE comment_reports SET status = 'DISMISSED', handled_by = ?, handled_at = ? WHERE id = ? AND status = 'OPEN'").bind(actor.id, at, reportId),
    auditStmt(env.DB, { actor: actor.id, action: "report.dismiss", entityType: "report", entityId: reportId, ip }, at),
  ]);
  return json({ ok: true });
}

export async function listNotifications(env: Env, user: SessionUser, url: URL): Promise<Response> {
  const unreadOnly = url.searchParams.get("unread") === "1";
  const rows = await env.DB.prepare(
    `SELECT id, kind, title, body, link, read_at, created_at FROM notifications WHERE user_id = ? ${unreadOnly ? "AND read_at IS NULL" : ""} ORDER BY created_at DESC LIMIT 100`
  ).bind(user.id).all();
  const unread = await env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL").bind(user.id).first<{ n: number }>();
  return json({ notifications: rows.results ?? [], unread: unread?.n ?? 0 });
}

export async function markNotificationsRead(env: Env, user: SessionUser, body: Record<string, unknown>): Promise<Response> {
  const at = now();
  if (body.all === true) {
    await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").bind(at, user.id).run();
  } else if (Array.isArray(body.ids)) {
    const ids = (body.ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 100);
    if (ids.length) {
      await env.DB.batch(ids.map((id) => env.DB.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?").bind(at, id, user.id)));
    }
  }
  return json({ ok: true });
}

export async function publishAnnouncement(env: Env, admin: AdminContext, actor: SessionUser, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "announcements.publish");
  const title = asString(body.title, "Title", 3, 140)!;
  const text = asString(body.body, "Body", 1, 5000)!;
  const at = now();
  const id = uid();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO announcements (id, title, body, created_by, published_at, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, title, text, actor.id, at, at),
    env.DB.prepare("INSERT INTO notifications (id, user_id, kind, title, body, link, read_at, email_status, created_at) SELECT lower(hex(randomblob(16))), id, 'ANNOUNCEMENT', ?, ?, '/announcements', NULL, NULL, ? FROM users WHERE status = 'active'").bind(title, text.slice(0, 500), at),
    auditStmt(env.DB, { actor: actor.id, action: "announcement.publish", entityType: "announcement", entityId: id, after: { title }, ip }, at),
  ]);
  return json({ ok: true, id }, 201);
}

export async function listAnnouncements(env: Env): Promise<Response> {
  const rows = await env.DB.prepare("SELECT id, title, body, published_at FROM announcements ORDER BY published_at DESC LIMIT 20").all();
  return json({ announcements: rows.results ?? [] });
}

export async function openDispute(env: Env, user: SessionUser, marketId: string, body: Record<string, unknown>): Promise<Response> {
  const reason = asString(body.reason, "Reason", 10, 2000)!;
  const m = await env.DB.prepare("SELECT status FROM markets WHERE id = ?").bind(marketId).first<any>();
  if (!m || m.status !== "RESOLVED") throw new HttpError(409, "Disputes can be filed on resolved markets.", "INVALID_STATE");
  const at = now();
  try {
    await env.DB.prepare("INSERT INTO disputes (id, market_id, user_id, reason, status, created_at) VALUES (?, ?, ?, ?, 'OPEN', ?)").bind(uid(), marketId, user.id, reason, at).run();
  } catch {
    throw new HttpError(409, "You have already filed a dispute for this market.", "DUPLICATE");
  }
  return json({ ok: true }, 201);
}

export async function handleDispute(env: Env, admin: AdminContext, actor: SessionUser, disputeId: string, body: Record<string, unknown>, ip: string): Promise<Response> {
  requirePermission(admin, "disputes.handle");
  const decision = asEnum(body.decision, "Decision", ["UPHELD", "DISMISSED"] as const);
  const note = asString(body.note, "Note", 3, 1000)!;
  const at = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE disputes SET status = ?, handled_by = ?, handled_at = ?, note = ? WHERE id = ? AND status = 'OPEN'").bind(decision, actor.id, at, note, disputeId),
    auditStmt(env.DB, { actor: actor.id, action: `dispute.${decision.toLowerCase()}`, entityType: "dispute", entityId: disputeId, reason: note, ip }, at),
  ]);
  return json({ ok: true });
}

export async function listDisputes(env: Env, admin: AdminContext): Promise<Response> {
  requirePermission(admin, "disputes.handle");
  const rows = await env.DB.prepare(
    `SELECT d.id, d.reason, d.status, d.created_at, d.note, m.id AS market_id, m.slug, m.question, m.outcome, u.public_id
     FROM disputes d JOIN markets m ON m.id = d.market_id JOIN users u ON u.id = d.user_id ORDER BY d.created_at DESC LIMIT 200`
  ).all();
  return json({ disputes: rows.results ?? [] });
}

export { clientIp, readJson };
