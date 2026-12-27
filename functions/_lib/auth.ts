/**
 * Oddly backend — authentication & session management.
 * Session = HMAC JWT in an httpOnly cookie, with a server-side registry row
 * (user_sessions) enabling revocation and expiry enforcement.
 */

import { Env, Ctx, now, uuid, randomDigits, getRow, allRows, run } from "./core.ts";
import {
  ApiError,
  getCookie,
  setCookie,
  clearCookie,
  email as validateEmail,
} from "./http.ts";
import {
  signToken,
  verifyToken,
  envSecret,
  generateOtp,
  hashOtp,
} from "./crypto.ts";

export const SESSION_COOKIE = "oddly_session";

export async function genUserId(db: D1Database): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const id = randomDigits(8);
    const existing = await getRow(db, "SELECT user_id FROM users WHERE user_id = ?", [id]);
    if (!existing) return id;
  }
  throw new ApiError(500, "id_generation_failed", "Could not allocate a unique user ID");
}

export async function createSession(
  env: Env,
  user_id: string,
  ip: string,
  ua: string,
  ttlSeconds: number
): Promise<string> {
  const jti = uuid();
  const expires = now() + ttlSeconds;
  await run(
    env.DB,
    "INSERT INTO user_sessions (id, user_id, ip, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    [jti, user_id, ip, ua, now(), expires]
  );
  const token = await signToken(
    { sub: user_id, jti },
    envSecret(env),
    ttlSeconds,
    env.JWT_ISSUER || "oddly"
  );
  return token;
}

export function sessionCookie(token: string, ttlSeconds: number): string {
  return setCookie(SESSION_COOKIE, token, { maxAge: ttlSeconds, secure: true });
}

export function expiredSessionCookie(): string {
  return clearCookie(SESSION_COOKIE);
}

/** Resolve the current session user from the request, or null. */
export async function getSessionUser(env: Env, req: Request): Promise<Ctx["user"]> {
  const token = getCookie(req, SESSION_COOKIE);
  if (!token) return undefined;
  const payload = await verifyToken(token, envSecret(env), env.JWT_ISSUER || "oddly");
  if (!payload) return undefined;
  const session = await getRow(
    env.DB,
    "SELECT id, expires_at, revoked_at FROM user_sessions WHERE id = ?",
    [payload.jti]
  );
  if (!session || session.revoked_at || (session.expires_at && session.expires_at < now())) {
    return undefined;
  }
  const user = await getRow(
    env.DB,
    `SELECT u.user_id, u.email, u.email_verified, u.status,
            a.role AS admin_role
       FROM users u
       LEFT JOIN admin_users a ON a.user_id = u.user_id
      WHERE u.user_id = ? AND u.status != 'deleted'`,
    [payload.sub]
  );
  if (!user) return undefined;
  return {
    user_id: user.user_id,
    email: user.email,
    email_verified: user.email_verified,
    status: user.status,
    role: user.admin_role || undefined,
  };
}

export function requireUser(ctx: Ctx): NonNullable<Ctx["user"]> {
  if (!ctx.user || ctx.user.status === "suspended") {
    throw new ApiError(401, "unauthenticated", "You must be signed in to do that");
  }
  return ctx.user;
}

export function requireAdmin(ctx: Ctx, allowModerator = false): NonNullable<Ctx["user"]> {
  const u = requireUser(ctx);
  const role = u.role;
  const allowed =
    role === "super_admin" || role === "admin" || (allowModerator && role === "moderator");
  if (!allowed) {
    throw new ApiError(403, "forbidden", "Administrator access required");
  }
  return u;
}

export async function destroySession(env: Env, jti: string): Promise<void> {
  await run(env.DB, "UPDATE user_sessions SET revoked_at = ? WHERE id = ?", [now(), jti]);
}

export async function recordActivity(
  db: D1Database,
  user_id: string,
  type: string,
  metadata: object = {},
  ip = "0.0.0.0"
): Promise<void> {
  await run(
    db,
    "INSERT INTO user_activity (user_id, type, metadata, ip, created_at) VALUES (?, ?, ?, ?, ?)",
    [user_id, type, JSON.stringify(metadata), ip, now()]
  );
}

// ---- OTP (email verification / password reset) ------------------------------

export interface OtpResult {
  code: string; // returned only in development / log mode
  expiresAt: number;
}

export async function createOtp(
  env: Env,
  opts: { user_id?: string; email: string; purpose: string; ttlSeconds: number }
): Promise<OtpResult> {
  const code = generateOtp(6);
  const hash = await hashOtp(code);
  const expires = now() + opts.ttlSeconds;
  // Invalidate any prior outstanding OTPs for this email+purpose.
  await run(
    env.DB,
    "UPDATE email_verifications SET consumed_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL",
    [now(), opts.email, opts.purpose]
  );
  await run(
    env.DB,
    "INSERT INTO email_verifications (user_id, email, code_hash, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [opts.user_id ?? null, opts.email, hash, opts.purpose, expires, now()]
  );
  return { code, expiresAt: expires };
}

export async function verifyOtp(
  db: D1Database,
  opts: { email: string; purpose: string; code: string; maxAttempts?: number }
): Promise<boolean> {
  const hash = await hashOtp(opts.code);
  const rows = await allRows(
    db,
    `SELECT id, code_hash, expires_at, attempts, consumed_at
       FROM email_verifications
      WHERE email = ? AND purpose = ? AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 5`,
    [opts.email, opts.purpose]
  );
  for (const row of rows) {
    if (row.consumed_at) continue;
    if (row.expires_at < now()) continue;
    if (row.attempts >= (opts.maxAttempts ?? 5)) continue;
    if (row.code_hash === hash) {
      await run(db, "UPDATE email_verifications SET consumed_at = ? WHERE id = ?", [now(), row.id]);
      return true;
    }
    await run(db, "UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?", [row.id]);
  }
  return false;
}
