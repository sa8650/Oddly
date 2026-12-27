/**
 * Oddly backend — user profile & account routes (self-service).
 * Routes: /profile (GET/PUT), /profile/avatar (POST), /profile (DELETE),
 *         /users/:user_id (GET), /users/username/:username (GET)
 */

import { Ctx, now, uuid, getRow, allRows, run, clampInt } from "../_lib/core.ts";
import { ApiError, ok, readJson, str, bool, cleanText, getIp } from "../_lib/http.ts";
import { requireUser } from "../_lib/auth.ts";
import { getSetting } from "../_lib/settings.ts";
import { buildMe } from "./auth.ts";
import { get, put, post, del as deleteRoute } from "../_lib/router.ts";

// ── Get full profile bundle ──────────────────────────────────────────────────
get("/profile", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const me = await buildMe(ctx.env, u.user_id);
  return ok(me);
}, "user");

// ── Update profile ───────────────────────────────────────────────────────────
put("/profile", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const body = await readJson(ctx.request);
  const displayName = body.displayName !== undefined
    ? str(body.displayName, { min: 1, max: 60, field: "displayName", required: true })
    : undefined;
  const username = body.username !== undefined
    ? str(body.username, { min: 3, max: 30, field: "username", required: true }).toLowerCase().replace(/[^a-z0-9_.]/g, "")
    : undefined;
  const bio = body.bio !== undefined
    ? cleanText(body.bio, 500)
    : undefined;
  const location = body.location !== undefined
    ? cleanText(body.location, 100)
    : undefined;
  const website = body.website !== undefined
    ? cleanText(body.website, 200)
    : undefined;
  const privacyProfile = body.privacyProfile !== undefined
    ? (body.privacyProfile === "private" ? "private" : "public")
    : undefined;
  const privacyActivity = body.privacyActivity !== undefined
    ? (body.privacyActivity === "private" ? "private" : "public")
    : undefined;

  if (displayName && !/[a-z]/i.test(displayName.trim())) {
    throw new ApiError(400, "bad_name", "displayName must contain a letter");
  }
  if (username && !/^[a-z][a-z0-9_.]*$/.test(username)) {
    throw new ApiError(400, "bad_username", "username must start with a letter and contain only letters/numbers/_/.");
  }
  if (website) {
    const w = website.trim();
    if (w && !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(w)) {
      throw new ApiError(400, "bad_url", "website must be a valid http(s) URL");
    }
  }
  if (username) {
    const existing = await getRow(ctx.env.DB, "SELECT user_id FROM user_profiles WHERE username = ? AND user_id != ?", [username, u.user_id]);
    if (existing) throw new ApiError(409, "username_taken", "That username is taken");
  }

  const updates: any[] = ["updated_at = ?"];
  const params: any[] = [now()];
  if (displayName !== undefined) { updates.push("display_name = ?"); params.push(displayName); }
  if (username !== undefined) { updates.push("username = ?"); params.push(username); }
  if (bio !== undefined) { updates.push("bio = ?"); params.push(bio); }
  if (location !== undefined) { updates.push("location = ?"); params.push(location); }
  if (website !== undefined) { updates.push("website = ?"); params.push(website); }
  if (privacyProfile !== undefined) { updates.push("privacy_profile = ?"); params.push(privacyProfile); }
  if (privacyActivity !== undefined) { updates.push("privacy_activity = ?"); params.push(privacyActivity); }
  params.push(u.user_id);

  await run(ctx.env.DB, `UPDATE user_profiles SET ${updates.join(", ")} WHERE user_id = ?`, params);
  const me = await buildMe(ctx.env, u.user_id);
  return ok(me);
});

// ── Avatar upload (R2-backed, URL stored in profile) ─────────────────────────
post("/profile/avatar", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const body = await readJson(ctx.request, 3 * 1024 * 1024);
  const raw = body.dataUrl || body.image || "";
  if (!raw) throw new ApiError(400, "missing_image", "Provide an image (data URL)");
  const match = raw.match(/^data:(image\/(png|jpeg|webp|gif));base64,(.+)$/);
  if (!match) throw new ApiError(400, "bad_image", "Image must be a PNG/JPEG/WebP/GIF data URL");
  const ext = match[2] === "jpeg" ? "jpg" : match[2];
  // Decode and size check.
  const b64 = match[3];
  if (b64.length > 2.6 * 1024 * 1024) throw new ApiError(413, "image_too_large", "Image exceeds 2 MB");
  let binary: Uint8Array;
  try {
    const b64Padded = b64 + "===".slice(0, (4 - (b64.length % 4)) % 4);
    const bin = atob(b64Padded);
    binary = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) binary[i] = bin.charCodeAt(i);
  } catch {
    throw new ApiError(400, "bad_image", "Malformed base64 image");
  }
  if (binary.length < 100) throw new ApiError(400, "bad_image", "Image too small");
  if (binary.length > 2 * 1024 * 1024) throw new ApiError(413, "image_too_large", "Image exceeds 2 MB");
  const key = `avatars/${u.user_id}/${uuid()}.${ext}`;
  await ctx.env.R2.put(key, binary, {
    httpMetadata: { contentType: match[1] },
    customMetadata: { user_id: u.user_id },
  });
  const avatarUrl = `/api/media/${key}`;
  await run(ctx.env.DB, "UPDATE user_profiles SET avatar_url = ?, updated_at = ? WHERE user_id = ?", [avatarUrl, now(), u.user_id]);
  return ok({ avatarUrl });
}, "user");

// ── Media proxy (R2 images) ─────────────────────────────────────────────────
export async function serveMedia(env: any, key: string): Promise<Response> {
  if (!key || key.includes("..")) return new Response("Bad request", { status: 400 });
  const obj = await env.R2.get(key);
  if (!obj) return new Response("Not found", { status: 404 });
  const head = obj.httpMetadata?.contentType || "application/octet-stream";
  const body = await obj.arrayBuffer();
  return new Response(body, {
    headers: {
      "content-type": head,
      "cache-control": "public, max-age=86400, immutable",
    },
  });
}

// ── Account deletion (soft) ──────────────────────────────────────────────────
deleteRoute("/profile", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const body = await readJson(ctx.request);
  const confirm = str(body.confirm ?? "", { required: true, field: "confirm" });
  if (confirm !== "DELETE") throw new ApiError(400, "confirm_required", "Send { confirm: 'DELETE' } to confirm");
  const user = await getRow(ctx.env.DB, "SELECT * FROM users WHERE user_id = ?", [u.user_id]);
  await run(ctx.env.DB, "UPDATE users SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE user_id = ?", [now(), now(), u.user_id]);
  await run(ctx.env.DB, "UPDATE user_sessions SET revoked_at = ? WHERE user_id = ?", [now(), u.user_id]);
  const me = await buildMe(ctx.env, u.user_id);
  // Build the expired cookie response.
  const { expiredSessionCookie } = await import("../_lib/auth.ts");
  return new Response(JSON.stringify({ ok: true, data: { deleted: true } }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "set-cookie": expiredSessionCookie(),
    },
  });
}, "user");

// ── Public profile by user_id ───────────────────────────────────────────────
get("/users/:user_id", async (ctx: Ctx) => {
  const target = await getRow(
    ctx.env.DB,
    `SELECT u.user_id, u.email_verified, u.status, u.created_at,
            p.display_name, p.username, p.bio, p.avatar_url, p.banner_url, p.location, p.website,
            p.privacy_profile, p.privacy_activity
       FROM users u LEFT JOIN user_profiles p ON p.user_id = u.user_id
      WHERE u.user_id = ? AND u.status != 'deleted'`,
    [ctx.params.user_id]
  );
  if (!target) throw new ApiError(404, "user_not_found", "User not found");
  const isSelf = ctx.user?.user_id === target.user_id;
  const privacy = target.privacy_profile || "public";
  if (privacy === "private" && !isSelf) throw new ApiError(403, "profile_private", "This profile is private");
  const stats = await loadPublicStats(ctx.env.DB, target.user_id);
  return ok({
    user_id: target.user_id,
    display_name: target.display_name,
    username: target.username,
    bio: target.bio,
    avatar_url: target.avatar_url,
    banner_url: target.banner_url,
    location: target.location,
    website: target.website,
    joined_at: target.created_at,
    privacy,
    email_verified: !!target.email_verified,
    stats,
  });
}, "public");

// ── Public profile by username ──────────────────────────────────────────────
get("/users/username/:username", async (ctx: Ctx) => {
  const username = str(ctx.params.username, { min: 3, max: 30, field: "username", required: true }).toLowerCase();
  const target = await getRow(
    ctx.env.DB,
    `SELECT u.user_id, u.email_verified, u.status, u.created_at,
            p.display_name, p.username, p.bio, p.avatar_url, p.banner_url, p.location, p.website,
            p.privacy_profile, p.privacy_activity
       FROM users u JOIN user_profiles p ON p.user_id = u.user_id
      WHERE p.username = ? AND u.status != 'deleted'`,
    [username]
  );
  if (!target) throw new ApiError(404, "user_not_found", "User not found");
  const isSelf = ctx.user?.user_id === target.user_id;
  const privacy = target.privacy_profile || "public";
  if (privacy === "private" && !isSelf) throw new ApiError(403, "profile_private", "This profile is private");
  const stats = await loadPublicStats(ctx.env.DB, target.user_id);
  return ok({
    user_id: target.user_id,
    display_name: target.display_name,
    username: target.username,
    bio: target.bio,
    avatar_url: target.avatar_url,
    banner_url: target.banner_url,
    location: target.location,
    website: target.website,
    joined_at: target.created_at,
    email_verified: !!target.email_verified,
    stats,
  });
}, "public");

async function loadPublicStats(db: D1Database, user_id: string) {
  const markets = await getRow(db, "SELECT COUNT(DISTINCT market_id) AS n FROM positions WHERE user_id = ?", [user_id]);
  const resolved = await getRow(db, "SELECT COUNT(*) AS n, COALESCE(SUM(realized_credits), 0) AS realized FROM positions WHERE user_id = ? AND status = 'resolved'", [user_id]);
  const open = await getRow(db, "SELECT COUNT(*) AS n FROM positions WHERE user_id = ? AND status = 'open'", [user_id]);
  return {
    markets_participated: markets?.n || 0,
    resolved_positions: resolved?.n || 0,
    realized_credits: resolved?.realized || 0,
    open_positions: open?.n || 0,
  };
}
