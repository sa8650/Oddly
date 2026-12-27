/**
 * Oddly backend — community comments (threaded) with likes/reports/moderation.
 * Routes: GET /markets/:id/comments, POST /markets/:id/comments,
 *         POST /comments/:id/like, POST /comments/:id/report, DELETE /comments/:id
 */

import { Ctx, now, uuid, getRow, allRows, run } from "../_lib/core.ts";
import { ApiError, ok, readJson, str, cleanText } from "../_lib/http.ts";
import { requireUser } from "../_lib/auth.ts";
import { get, post, del } from "../_lib/router.ts";

// ── List comments (threaded) ─────────────────────────────────────────────────
get("/markets/:id/comments", async (ctx: Ctx) => {
  const id = ctx.params.id;
  const sort = (ctx.url.searchParams.get("sort") || "newest").toLowerCase(); // newest|popular
  const roots = await allRows(
    ctx.env.DB,
    `SELECT c.*, p.display_name, p.username, p.avatar_url
       FROM market_comments c
       JOIN user_profiles p ON p.user_id = c.user_id
      WHERE c.market_id = ? AND c.parent_id IS NULL AND c.status = 'visible' AND c.deleted_at IS NULL
      ORDER BY ${sort === "popular" ? "c.likes_count DESC, c.created_at DESC" : "c.created_at DESC"}
      LIMIT 100`,
    [id]
  );
  const repliesMap: Record<string, any[]> = {};
  for (const root of roots) {
    repliesMap[root.id] = await allRows(
      ctx.env.DB,
      `SELECT c.*, p.display_name, p.username, p.avatar_url
         FROM market_comments c
         JOIN user_profiles p ON p.user_id = c.user_id
        WHERE c.parent_id = ? AND c.status = 'visible' AND c.deleted_at IS NULL
        ORDER BY c.created_at ASC LIMIT 50`,
      [root.id]
    );
  }
  const items = roots.map((root) => ({
    id: root.id,
    marketId: root.market_id,
    userId: root.user_id,
    username: root.username,
    displayName: root.display_name,
    avatarUrl: root.avatar_url,
    body: root.body,
    likes: root.likes_count,
    replies: root.replies_count,
    reports: root.reports_count,
    createdAt: root.created_at,
    updatedAt: root.updated_at,
    repliesItems: (repliesMap[root.id] || []).map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      body: r.body,
      likes: r.likes_count,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  }));
  const total = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM market_comments WHERE market_id = ? AND parent_id IS NULL AND deleted_at IS NULL AND status = 'visible'", [id]);
  return ok({ items, total: total?.n || 0 });
}, "public");

// ── Add comment ──────────────────────────────────────────────────────────────
post("/markets/:id/comments", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const id = ctx.params.id;
  const body = await readJson(ctx.request);
  const text = cleanText(body.body, 2000);
  if (!text) throw new ApiError(400, "empty_body", "Comment cannot be empty");
  const parentId = body.parentId ? str(body.parentId, { required: true }) : null;

  const market = await getRow(ctx.env.DB, "SELECT status FROM markets WHERE id = ?", [id]);
  if (!market) throw new ApiError(404, "market_not_found", "Market not found");

  // Rate limit: 10 comments in the last 60s.
  const recent = await getRow(
    ctx.env.DB,
    "SELECT COUNT(*) AS n FROM market_comments WHERE user_id = ? AND created_at > ?",
    [u.user_id, now() - 60]
  );
  if ((recent?.n || 0) >= 10) throw new ApiError(429, "rate_limited", "Too many comments — please slow down");

  if (parentId) {
    const parent = await getRow(ctx.env.DB, "SELECT id, status, deleted_at FROM market_comments WHERE id = ? AND market_id = ?", [parentId, id]);
    if (!parent || parent.status !== "visible" || parent.deleted_at) throw new ApiError(404, "parent_not_found", "Parent comment not found");
  }

  const cid = uuid();
  await run(
    ctx.env.DB,
    `INSERT INTO market_comments (id, market_id, user_id, parent_id, body, status, likes_count, replies_count, reports_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'visible', 0, 0, 0, ?, ?)`,
    [cid, id, u.user_id, parentId, text, now(), now()]
  );
  // Bump counts.
  if (parentId) {
    await run(ctx.env.DB, "UPDATE market_comments SET replies_count = replies_count + 1 WHERE id = ?", [parentId]);
  }
  await run(ctx.env.DB, "UPDATE markets SET comments_count = comments_count + 1 WHERE id = ?", [id]);

  // Notify parent author on reply.
  if (parentId) {
    const parent = await getRow(ctx.env.DB, "SELECT user_id FROM market_comments WHERE id = ?", [parentId]);
    if (parent && parent.user_id !== u.user_id) {
      await run(
        ctx.env.DB,
        `INSERT INTO notifications (id, user_id, type, title, body, link, created_at)
         VALUES (?, ?, 'comment_reply', ?, ?, ?, ?)`,
        [
          uuid(), parent.user_id,
          "New reply on your comment",
          "Someone replied to your comment",
          `/markets/${id}#comment-${cid}`,
          now(),
        ]
      ).catch(() => {});
    }
  }

  return ok({ id: cid, marketId: id, parentId, body: text, createdAt: now() });
}, "user");

// ── Toggle like ──────────────────────────────────────────────────────────────
post("/comments/:id/like", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const cid = ctx.params.id;
  const comment = await getRow(ctx.env.DB, "SELECT id, status FROM market_comments WHERE id = ? AND deleted_at IS NULL", [cid]);
  if (!comment || comment.status !== "visible") throw new ApiError(404, "comment_not_found", "Comment not found");
  const existing = await getRow(ctx.env.DB, "SELECT id FROM comment_reactions WHERE comment_id = ? AND user_id = ? AND type = 'like'", [cid, u.user_id]);
  if (existing) {
    await run(ctx.env.DB, "DELETE FROM comment_reactions WHERE id = ?", [existing.id]);
    await run(ctx.env.DB, "UPDATE market_comments SET likes_count = MAX(0, likes_count - 1) WHERE id = ?", [cid]);
    return ok({ liked: false });
  }
  await run(ctx.env.DB, "INSERT INTO comment_reactions (comment_id, user_id, type, created_at) VALUES (?, ?, 'like', ?)", [cid, u.user_id, now()]);
  await run(ctx.env.DB, "UPDATE market_comments SET likes_count = likes_count + 1 WHERE id = ?", [cid]);
  return ok({ liked: true });
}, "user");

// ── Report comment ────────────────────────────────────────────────────────────
post("/comments/:id/report", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const cid = ctx.params.id;
  const body = await readJson(ctx.request);
  const reason = cleanText(body.reason, 300);
  if (!reason) throw new ApiError(400, "empty_reason", "Provide a reason");
  const comment = await getRow(ctx.env.DB, "SELECT id, status, user_id FROM market_comments WHERE id = ?", [cid]);
  if (!comment) throw new ApiError(404, "comment_not_found", "Comment not found");
  if (comment.user_id === u.user_id) throw new ApiError(400, "self_report", "You cannot report your own comment");
  const existing = await getRow(ctx.env.DB, "SELECT id FROM comment_reports WHERE comment_id = ? AND user_id = ?", [cid, u.user_id]);
  if (existing) throw new ApiError(409, "already_reported", "You already reported this comment");
  await run(
    ctx.env.DB,
    `INSERT INTO comment_reports (id, comment_id, user_id, reason, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)`,
    [uuid(), cid, u.user_id, reason, now()]
  );
  await run(ctx.env.DB, "UPDATE market_comments SET reports_count = reports_count + 1 WHERE id = ?", [cid]);
  return ok({ reported: true });
}, "user");

// ── Delete comment (owner or moderator) ───────────────────────────────────────
del("/comments/:id", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const cid = ctx.params.id;
  const comment = await getRow(ctx.env.DB, "SELECT id, user_id, status FROM market_comments WHERE id = ?", [cid]);
  if (!comment) throw new ApiError(404, "comment_not_found", "Comment not found");
  const isOwner = comment.user_id === u.user_id;
  const isMod = ctx.user?.role === "super_admin" || ctx.user?.role === "admin" || ctx.user?.role === "moderator";
  if (!isOwner && !isMod) throw new ApiError(403, "forbidden", "Not allowed to delete this comment");
  await run(ctx.env.DB, "UPDATE market_comments SET deleted_at = ?, status = 'removed' WHERE id = ?", [now(), cid]);
  await run(ctx.env.DB, "UPDATE markets SET comments_count = MAX(0, comments_count - 1) WHERE id = (SELECT market_id FROM market_comments WHERE id = ?)", [cid]);
  return ok({ deleted: true });
}, "user");

// ── Admin: list & review reports ─────────────────────────────────────────────
get("/admin/reports", async (ctx: Ctx) => {
  requireAdminFor(ctx);
  const status = (ctx.url.searchParams.get("status") || "pending").toLowerCase();
  const rows = await allRows(
    ctx.env.DB,
    `SELECT r.*, c.body AS comment_body, c.market_id, u.username AS reporter_username
       FROM comment_reports r
       JOIN market_comments c ON c.id = r.comment_id
       JOIN user_profiles u ON u.user_id = r.user_id
      WHERE r.status = ?
      ORDER BY r.created_at DESC LIMIT 100`,
    [status]
  );
  return ok({ items: rows });
}, "admin");

post("/admin/reports/:id/resolve", async (ctx: Ctx) => {
  requireAdminFor(ctx);
  const report = await getRow(ctx.env.DB, "SELECT * FROM comment_reports WHERE id = ?", [ctx.params.id]);
  if (!report) throw new ApiError(404, "report_not_found", "Report not found");
  await run(ctx.env.DB, "UPDATE comment_reports SET status = 'reviewed', reviewed_at = ?, reviewed_by = ? WHERE id = ?", [now(), ctx.user!.user_id, ctx.params.id]);
  await run(ctx.env.DB, "UPDATE market_comments SET status = 'removed' WHERE id = ?", [report.comment_id]);
  return ok({ reviewed: true });
}, "admin");

post("/admin/reports/:id/dismiss", async (ctx: Ctx) => {
  requireAdminFor(ctx);
  const report = await getRow(ctx.env.DB, "SELECT * FROM comment_reports WHERE id = ?", [ctx.params.id]);
  if (!report) throw new ApiError(404, "report_not_found", "Report not found");
  await run(ctx.env.DB, "UPDATE comment_reports SET status = 'dismissed', reviewed_at = ?, reviewed_by = ? WHERE id = ?", [now(), ctx.user!.user_id, ctx.params.id]);
  return ok({ dismissed: true });
}, "admin");

// ── Admin: list & moderate comments ───────────────────────────────────────────
get("/admin/comments", async (ctx: Ctx) => {
  requireAdminFor(ctx);
  const id = ctx.params.id;
  const rows = await allRows(
    ctx.env.DB,
    `SELECT c.*, u.username AS comment_username
       FROM market_comments c JOIN user_profiles u ON u.user_id = c.user_id
      WHERE c.market_id = ? ORDER BY c.created_at DESC LIMIT 100`,
    [id]
  );
  return ok({ items: rows });
}, "admin");

del("/admin/comments/:id", async (ctx: Ctx) => {
  requireAdminFor(ctx);
  const comment = await getRow(ctx.env.DB, "SELECT id FROM market_comments WHERE id = ?", [ctx.params.id]);
  if (!comment) throw new ApiError(404, "comment_not_found", "Comment not found");
  await run(ctx.env.DB, "UPDATE market_comments SET deleted_at = ?, status = 'removed' WHERE id = ?", [now(), ctx.params.id]);
  return ok({ deleted: true });
}, "admin");

function requireAdminFor(ctx: Ctx) {
  // Inline to avoid circular import; moderator+ acceptable.
  const roles = ["super_admin", "admin", "moderator"];
  if (!ctx.user || !roles.includes(ctx.user.role || "")) throw new ApiError(403, "forbidden", "Moderator access required");
  return ctx.user;
}
