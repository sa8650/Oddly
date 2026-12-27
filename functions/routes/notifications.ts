/**
 * Oddly backend — notifications (in-app) + preferences.
 * Routes: GET /notifications, GET /notifications/preferences,
 *         PUT /notifications/preferences, POST /notifications/:id/read, POST /notifications/read-all
 */

import { Ctx, now, getRow, allRows, run, clampInt, paginate, pageEnvelope } from "../_lib/core.ts";
import { ok, readJson, bool } from "../_lib/http.ts";
import { requireUser } from "../_lib/auth.ts";
import { get, put, post } from "../_lib/router.ts";

get("/notifications", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const page = clampInt(parseInt(ctx.url.searchParams.get("page") || "1", 10), 1, 10000);
  const pageSize = clampInt(parseInt(ctx.url.searchParams.get("pageSize") || "20", 10), 1, 50);
  const { page: p, pageSize: ps, offset } = paginate({ page, pageSize, max: 50 });
  const total = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?", [u.user_id]);
  const unread = await getRow(ctx.env.DB, "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0", [u.user_id]);
  const rows = await allRows(
    ctx.env.DB,
    `SELECT id, type, title, body, link, read, created_at
       FROM notifications
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?`,
    [u.user_id, ps, offset]
  );
  return ok({ ...pageEnvelope(rows, p, ps, total?.n || 0), unread: unread?.n || 0 });
}, "user");

post("/notifications/:id/read", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  await run(ctx.env.DB, "UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?", [ctx.params.id, u.user_id]);
  return ok({ read: true });
}, "user");

post("/notifications/read-all", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  await run(ctx.env.DB, "UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0", [u.user_id]);
  return ok({ read: true });
}, "user");

get("/notifications/preferences", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const row = await getRow(ctx.env.DB, "SELECT * FROM user_notification_settings WHERE user_id = ?", [u.user_id]);
  return ok({
    inapp: row ? !!row.inapp_enabled : true,
    emailOrderExecuted: row ? !!row.email_order_executed : true,
    emailMarketResolved: row ? !!row.email_market_resolved : true,
    emailCommentReply: row ? !!row.email_comment_reply : true,
    emailTransferReceived: row ? !!row.email_transfer_received : true,
    emailAnnouncements: row ? !!row.email_announcements : true,
    emailMarketing: row ? !!row.email_marketing : false,
  });
}, "user");

put("/notifications/preferences", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const body = await readJson(ctx.request);
  const updates: string[] = ["updated_at = ?"];
  const params: any[] = [now()];
  if (body.inapp !== undefined) { updates.push("inapp_enabled = ?"); params.push(bool(body.inapp) ? 1 : 0); }
  if (body.emailOrderExecuted !== undefined) { updates.push("email_order_executed = ?"); params.push(bool(body.emailOrderExecuted) ? 1 : 0); }
  if (body.emailMarketResolved !== undefined) { updates.push("email_market_resolved = ?"); params.push(bool(body.emailMarketResolved) ? 1 : 0); }
  if (body.emailCommentReply !== undefined) { updates.push("email_comment_reply = ?"); params.push(bool(body.emailCommentReply) ? 1 : 0); }
  if (body.emailTransferReceived !== undefined) { updates.push("email_transfer_received = ?"); params.push(bool(body.emailTransferReceived) ? 1 : 0); }
  if (body.emailAnnouncements !== undefined) { updates.push("email_announcements = ?"); params.push(bool(body.emailAnnouncements) ? 1 : 0); }
  if (body.emailMarketing !== undefined) { updates.push("email_marketing = ?"); params.push(bool(body.emailMarketing) ? 1 : 0); }
  params.push(u.user_id);
  await run(ctx.env.DB, `UPDATE user_notification_settings SET ${updates.join(", ")} WHERE user_id = ?`, params);
  return ok({ updated: true });
}, "user");
