/**
 * Oddly — single catch-all API entrypoint.
 * All /api/* requests land here; the router matches the path and the
 * registered handlers are dispatched with an authenticated Ctx.
 */

import { Env, Ctx, boolEnv } from "../_lib/core.ts";
import { dispatch } from "../_lib/router.ts";
import { getSessionUser } from "../_lib/auth.ts";
import { ApiError, fail, json, getIp } from "../_lib/http.ts";
import { getSettingFlag } from "../_lib/settings.ts";

// Side-effect imports — register route handlers.
import "../routes/auth.ts";
import "../routes/users.ts";
import "../routes/markets.ts";
import "../routes/trades.ts";
import "../routes/portfolio.ts";
import "../routes/comments.ts";
import "../routes/notifications.ts";
import "../routes/leaderboard.ts";
import "../routes/campaigns.ts";
import "../routes/transfers.ts";
import "../routes/admin.ts";
import { serveMedia } from "../routes/users.ts";

const ADMIN_ROLES = new Set(["super_admin", "admin"]);
const MOD_ROLES = new Set(["super_admin", "admin", "moderator"]);

async function handle(context: { request: Request; env: Env; params: Record<string, string> }): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = (url.pathname.replace(/^\/api/, "") || "/").split("?")[0];
  const match = dispatch(request.method, pathname);
  if (pathname.startsWith("/media/")) {
    const key = pathname.slice("/media/".length);
    return serveMedia(env, key);
  }

  if (!match) {
    return fail(new ApiError(404, "not_found", "Not found"));
  }

  const ip = getIp(request);
  let user = null;
  try {
    user = await getSessionUser(env, request);
  } catch {
    user = null;
  }

  try {
    // Maintenance mode blocks everyone except admins.
    const maintenance = boolEnv(env.MAINTENANCE_MODE, false)
      || (await getSettingFlag(env.DB, "maintenance_mode", false).catch(() => false));
    const isAdmin = !!user && ADMIN_ROLES.has(user.role || "");
    if (maintenance && !isAdmin) {
      return fail(new ApiError(503, "maintenance", "The site is under maintenance"));
    }

    // Access control (defense in depth — handlers also re-check).
    if (match.access === "user" || match.access === "admin" || match.access === "moderator") {
      if (!user) return fail(new ApiError(401, "unauthenticated", "You must be signed in"));
    }
    if (match.access === "admin" && !isAdmin) {
      return fail(new ApiError(403, "forbidden", "Administrator access required"));
    }
    if (match.access === "moderator" && !MOD_ROLES.has(user?.role || "")) {
      return fail(new ApiError(403, "forbidden", "Moderator access required"));
    }

    const ctx: Ctx = { env, request, url, user: user ?? undefined, params: match.params, ip };
    return await match.handler(ctx);
  } catch (e: any) {
    if (e instanceof ApiError) return fail(e);
    console.error("[oddly]", e?.stack || e);
    return json({ ok: false, error: { code: "internal_error", message: "Internal error" } }, 500);
  }
}

export const onRequest = handle;
export const onRequestGet = handle;
export const onRequestPost = handle;
export const onRequestPut = handle;
export const onRequestDelete = handle;
export const onRequestPatch = handle;
