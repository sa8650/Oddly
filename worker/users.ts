import type { Env } from "./env";
import { HttpError, randomInt, readJson, asString, json, uid, now } from "./lib";
import { SessionUser, notifyStmt } from "./db";

export async function generatePublicId(db: D1Database): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = String(randomInt(10000000, 99999999));
    const taken = await db.prepare("SELECT 1 FROM users WHERE public_id = ?").bind(candidate).first();
    if (!taken) return candidate;
  }
  throw new HttpError(500, "Could not allocate a user ID. Please retry.", "ID_ALLOCATION");
}

export async function getProfile(env: Env, user: SessionUser): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT u.public_id, u.email, u.username, u.display_name, u.bio, u.avatar_media_id, u.is_public_profile,
            u.show_positions, u.notify_email, u.email_verified_at, u.created_at, u.last_login_at,
            u.trading_restricted, u.transfers_restricted, u.promo_eligible, u.transfer_limit_units,
            (SELECT role FROM admin_users WHERE user_id = u.id AND disabled_at IS NULL) AS admin_role
     FROM users u WHERE u.id = ?`
  ).bind(user.id).first<any>();
  if (!row) throw new HttpError(404, "Account not found.", "NOT_FOUND");
  return json({
    profile: {
      publicId: row.public_id,
      email: row.email,
      username: row.username,
      displayName: row.display_name,
      bio: row.bio,
      avatarUrl: row.avatar_media_id ? `/api/media/${row.avatar_media_id}` : null,
      isPublicProfile: !!row.is_public_profile,
      showPositions: !!row.show_positions,
      notifyEmail: !!row.notify_email,
      emailVerifiedAt: row.email_verified_at,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
      tradingRestricted: !!row.trading_restricted,
      transfersRestricted: !!row.transfers_restricted,
      promoEligible: !!row.promo_eligible,
      transferLimitUnits: row.transfer_limit_units,
      adminRole: row.admin_role ?? null,
    },
  });
}

export async function updateProfile(req: Request, env: Env, user: SessionUser): Promise<Response> {
  const body = await readJson(req);
  const username = body.username === undefined || body.username === "" ? null : asString(body.username, "Username", 3, 24)!;
  if (username !== null && !/^[a-zA-Z0-9_]+$/.test(username)) {
    throw new HttpError(400, "Username may only contain letters, numbers and underscores.", "VALIDATION");
  }
  const displayName = asString(body.displayName, "Display name", 1, 60, true);
  const bio = asString(body.bio, "Biography", 1, 280, true);
  const isPublic = body.isPublicProfile === undefined ? !!user.is_public_profile : !!body.isPublicProfile;
  const showPositions = body.showPositions === undefined ? !!user.show_positions : !!body.showPositions;
  const notifyEmail = body.notifyEmail === undefined ? !!user.notify_email : !!body.notifyEmail;
  let avatar: string | null | undefined = undefined;
  if (body.avatarMediaId !== undefined) {
    if (body.avatarMediaId === null) avatar = null;
    else {
      const m = await env.DB.prepare("SELECT id FROM media_assets WHERE id = ? AND owner_user_id = ? AND kind = 'avatar'")
        .bind(String(body.avatarMediaId), user.id)
        .first<{ id: string }>();
      if (!m) throw new HttpError(400, "Avatar upload not found.", "VALIDATION");
      avatar = m.id;
    }
  }
  if (username) {
    const taken = await env.DB.prepare("SELECT id FROM users WHERE username = ? AND id <> ?").bind(username, user.id).first();
    if (taken) throw new HttpError(409, "That username is taken.", "USERNAME_TAKEN");
  }
  try {
    await env.DB.prepare(
      `UPDATE users SET username = ?, display_name = ?, bio = ?, is_public_profile = ?, show_positions = ?,
        notify_email = ?, avatar_media_id = CASE WHEN ? THEN ? ELSE avatar_media_id END, updated_at = ?
       WHERE id = ?`
    ).bind(
      username,
      displayName,
      bio,
      isPublic ? 1 : 0,
      showPositions ? 1 : 0,
      notifyEmail ? 1 : 0,
      avatar === undefined ? 0 : 1,
      avatar ?? null,
      now(),
      user.id
    ).run();
  } catch (e) {
    if (e instanceof Error && /UNIQUE/.test(e.message)) throw new HttpError(409, "That username is taken.", "USERNAME_TAKEN");
    throw e;
  }
  return json({ ok: true });
}

export async function publicProfile(env: Env, publicId: string, viewer: SessionUser | null): Promise<Response> {
  if (!/^\d{8}$/.test(publicId)) throw new HttpError(404, "User not found.", "NOT_FOUND");
  const u = await env.DB.prepare(
    `SELECT id, public_id, username, display_name, bio, avatar_media_id, is_public_profile, show_positions, created_at, status
     FROM users WHERE public_id = ? AND status IN ('active','suspended')`
  ).bind(publicId).first<any>();
  if (!u) throw new HttpError(404, "User not found.", "NOT_FOUND");
  const isSelf = viewer?.id === u.id;
  const base = {
    publicId: u.public_id,
    username: u.username,
    displayName: u.display_name,
    avatarUrl: u.avatar_media_id ? `/api/media/${u.avatar_media_id}` : null,
    createdAt: u.created_at,
    isPublic: !!u.is_public_profile,
  };
  if (!u.is_public_profile && !isSelf) {
    return json({ profile: base, private: true });
  }
  const stats = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM trades WHERE taker_user_id = ? OR maker_user_id = ?) AS trades,
            (SELECT COUNT(*) FROM comments WHERE user_id = ? AND status = 'VISIBLE') AS comments`
  ).bind(u.id, u.id, u.id).first<{ trades: number; comments: number }>();
  let positions: unknown[] = [];
  if (u.show_positions || isSelf) {
    const rows = await env.DB.prepare(
      `SELECT p.outcome, p.shares, m.slug, m.question, m.status FROM positions p JOIN markets m ON m.id = p.market_id
       WHERE p.user_id = ? AND p.shares > 0 ORDER BY p.shares DESC LIMIT 20`
    ).bind(u.id).all();
    positions = rows.results ?? [];
  }
  return json({ profile: { ...base, stats: { trades: stats?.trades ?? 0, comments: stats?.comments ?? 0 }, positions, showPositions: !!u.show_positions } });
}

export async function searchUsers(env: Env, publicId: string): Promise<Response> {
  if (!/^\d{8}$/.test(publicId)) throw new HttpError(400, "Enter an 8-digit User ID.", "VALIDATION");
  const u = await env.DB.prepare(
    "SELECT public_id, username, display_name, avatar_media_id FROM users WHERE public_id = ? AND status = 'active'"
  ).bind(publicId).first<any>();
  if (!u) return json({ user: null });
  return json({
    user: { publicId: u.public_id, username: u.username, displayName: u.display_name, avatarUrl: u.avatar_media_id ? `/api/media/${u.avatar_media_id}` : null },
  });
}

export { notifyStmt, uid };
