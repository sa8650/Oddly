import type { Env } from "./env";
import { DEFAULTS } from "./constants";
import { getSettings, s, b, n, createSession, rateLimit, sessionIdFor, ledgerMove, notifyStmt, currentUser, SessionUser } from "./db";
import { sendEmail } from "./email";
import { HttpError, now, uid, randomCode, hmacHex, hashPassword, verifyPassword, asString, readJson, clientIp, json, toUnits } from "./lib";
import { generatePublicId } from "./users";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_FAILED_LOGINS = 8;
const LOCK_MS = 15 * 60 * 1000;

function normEmail(v: unknown): string {
  let raw: string;
  try {
    raw = asString(v, "Email", 5, 254)!;
  } catch (e) {
    if (e instanceof HttpError) throw new HttpError(e.status, e.message, e.code, "email");
    throw e;
  }
  const e = raw.toLowerCase();
  if (!EMAIL_RE.test(e)) throw new HttpError(400, "Enter a valid email address.", "VALIDATION", "email");
  return e;
}

function passwordRule(v: unknown): string {
  let p: string;
  try {
    p = asString(v, "Password", 10, 200)!;
  } catch (e) {
    if (e instanceof HttpError) throw new HttpError(e.status, e.message, e.code, "password");
    throw e;
  }
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) {
    throw new HttpError(400, "Password must include a letter and a number.", "VALIDATION", "password");
  }
  return p;
}

async function issueCode(env: Env, db: D1Database, userId: string, purpose: "verify" | "reset"): Promise<string> {
  const code = randomCode(6);
  const hash = await hmacHex(env.SESSION_SECRET, `${purpose}:${userId}:${code}`);
  await db
    .prepare("INSERT INTO email_codes (id, user_id, purpose, code_hash, attempts, expires_at, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)")
    .bind(uid(), userId, purpose, hash, now() + CODE_TTL_MS, now())
    .run();
  return code;
}

async function deliverCode(env: Env, email: string, code: string, purpose: "verify" | "reset") {
  const subject = purpose === "verify" ? "Your Oddly verification code" : "Your Oddly password reset code";
  const text =
    purpose === "verify"
      ? `Your Oddly verification code is ${code}. It expires in 10 minutes. If you did not create an account, ignore this email.`
      : `Your Oddly password reset code is ${code}. It expires in 10 minutes. If you did not request this, ignore this email and consider changing your password.`;
  const result = await sendEmail(env, email, subject, text);
  if (!result.ok) {
    throw new HttpError(503, `We could not send the email right now (${result.error}).`, "EMAIL_FAILED");
  }
}

export async function register(req: Request, env: Env): Promise<Response> {
  const db = env.DB;
  const body = await readJson(req);
  const settings = await getSettings(db);
  if (!b(settings, "registration_enabled")) throw new HttpError(403, "Registration is currently closed.", "REGISTRATION_CLOSED");
  const ip = clientIp(req);
  await rateLimit(db, `register:ip:${ip}`, 10, 3600);
  const email = normEmail(body.email);
  const password = passwordRule(body.password);
  const username = asString(body.username, "Username", 3, 24, true);
  if (username && !/^[a-zA-Z0-9_]+$/.test(username)) {
    throw new HttpError(400, "Username may only contain letters, numbers and underscores.", "VALIDATION", "username");
  }
  const verificationRequired = b(settings, "email_verification_required");
  const existing = await db
    .prepare("SELECT id, email_verified_at, status FROM users WHERE email = ?")
    .bind(email)
    .first<{ id: string; email_verified_at: number | null; status: string }>();
  if (existing && existing.status !== "deleted") {
    if (existing.email_verified_at) {
      throw new HttpError(409, "An account with this email already exists. Log in instead, or reset your password if you forgot it.", "EMAIL_TAKEN", "email");
    }
    if (!verificationRequired) {
      // An administrator has explicitly turned email verification off. Only in
      // that state may an existing unverified account proceed: mark it verified
      // (audited below through the reward/notice path) and let the owner sign in.
      // The stored password is never changed by a registration attempt.
      const at = now();
      await db
        .prepare("UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ? AND email_verified_at IS NULL")
        .bind(at, at, existing.id)
        .run();
      try {
        await grantSignupReward(db, existing.id, settings);
      } catch (e) {
        console.error("signup reward failed", e instanceof Error ? e.message.slice(0, 200) : "unknown");
      }
      return json({ ok: true, verified: true, message: "Account created. You can now sign in." }, 201);
    }
    // Unverified account and verification is required: send a fresh code to the
    // mailbox owner. The registration password is not applied to the old account.
    const code = await issueCode(env, db, existing.id, "verify");
    await deliverCode(env, email, code, "verify");
    return json(
      { ok: true, verified: false, message: "An account with this email exists but is not verified yet. We emailed you a new verification code." },
      202
    );
  }
  if (username) {
    const taken = await db.prepare("SELECT 1 FROM users WHERE username = ?").bind(username).first();
    if (taken) throw new HttpError(409, "That username is taken.", "USERNAME_TAKEN", "username");
  }
  const id = uid();
  const publicId = await generatePublicId(db);
  const hash = await hashPassword(password);
  const at = now();
  await db.batch([
    db
      .prepare(
        "INSERT INTO users (id, public_id, email, password_hash, username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(id, publicId, email, hash, username, at, at),
    db.prepare("INSERT INTO balances (user_id, available_units, reserved_units, updated_at) VALUES (?, 0, 0, ?)").bind(id, at),
  ]);
  if (!verificationRequired) {
    // Verification is off: no code is issued and Resend is never contacted, so a
    // missing email provider can never break registration in this state.
    await db.prepare("UPDATE users SET email_verified_at = ? WHERE id = ?").bind(at, id).run();
    try {
      await grantSignupReward(db, id, settings);
    } catch (e) {
      console.error("signup reward failed", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    }
    return json({ ok: true, verified: true, message: "Account created. You can now sign in." }, 201);
  }
  const code = await issueCode(env, db, id, "verify");
  try {
    await deliverCode(env, email, code, "verify");
  } catch (err) {
    // The verification email could not be sent. Roll the half-created account
    // back so the address is not stranded unverified and the user can retry
    // once the administrator has configured email.
    await db.batch([
      db.prepare("DELETE FROM email_codes WHERE user_id = ?").bind(id),
      db.prepare("DELETE FROM balances WHERE user_id = ?").bind(id),
      db.prepare("DELETE FROM users WHERE id = ?").bind(id),
    ]);
    throw err;
  }
  return json({ ok: true, verified: false, message: "Account created. Enter the verification code we emailed you." }, 201);
}

export async function grantSignupReward(db: D1Database, userId: string, settings: Record<string, string | number | boolean>): Promise<number> {
  if (!b(settings, "signup_reward_enabled")) return 0;
  const user = await db.prepare("SELECT promo_eligible FROM users WHERE id = ?").bind(userId).first<{ promo_eligible: number }>();
  if (!user || user.promo_eligible !== 1) return 0;
  const amount = toUnits(n(settings, "signup_reward_credits"));
  if (amount <= 0) return 0;
  const used = await db
    .prepare("SELECT COALESCE(SUM(amount_units), 0) AS total FROM promo_rewards")
    .first<{ total: number }>();
  const cap = toUnits(n(settings, "promo_max_credits"));
  if ((used?.total ?? 0) + amount > cap) return 0;
  const ledgerId = uid();
  const expiryDays = n(settings, "promo_expiry_days");
  const expiresAt = expiryDays > 0 ? now() + expiryDays * 86400000 : null;
  const move = ledgerMove(db, {
    userId,
    dAvail: amount,
    dRes: 0,
    type: "SIGNUP_REWARD",
    idem: `signup-reward:${userId}`,
    memo: "Signup reward",
  });
  try {
    await db.batch([
      db
        .prepare("INSERT INTO promo_rewards (id, user_id, amount_units, ledger_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(uid(), userId, amount, ledgerId, expiresAt, now()),
      ...move,
      notifyStmt(db, userId, "SIGNUP_REWARD", "Signup credits received", `${n(settings, "signup_reward_credits")} credits were added to your balance.`, "/portfolio"),
    ]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/UNIQUE|PRIMARY/.test(msg)) return 0;
    throw e;
  }
  return amount;
}

export async function verifyEmail(req: Request, env: Env): Promise<Response> {
  const db = env.DB;
  const body = await readJson(req);
  const email = normEmail(body.email);
  const code = asString(body.code, "Code", 6, 6)!;
  const ip = clientIp(req);
  await rateLimit(db, `verify:ip:${ip}`, 30, 900);
  const user = await db.prepare("SELECT id, email_verified_at FROM users WHERE email = ? AND status = 'active'").bind(email).first<{ id: string; email_verified_at: number | null }>();
  if (!user) throw new HttpError(400, "That code is invalid or has expired.", "CODE_INVALID");
  const settings = await getSettings(db);
  if (user.email_verified_at) {
    return json({ ok: true, alreadyVerified: true });
  }
  const row = await db
    .prepare(
      "SELECT id, code_hash, attempts, expires_at FROM email_codes WHERE user_id = ? AND purpose = 'verify' AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1"
    )
    .bind(user.id)
    .first<{ id: string; code_hash: string; attempts: number; expires_at: number }>();
  if (!row || row.expires_at < now() || row.attempts >= MAX_CODE_ATTEMPTS) {
    throw new HttpError(400, "That code is invalid or has expired. Request a new code.", "CODE_INVALID");
  }
  await db.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?").bind(row.id).run();
  const expected = await hmacHex(env.SESSION_SECRET, `verify:${user.id}:${code}`);
  if (expected !== row.code_hash) throw new HttpError(400, "That code is invalid or has expired.", "CODE_INVALID");
  await db.batch([
    db.prepare("UPDATE email_codes SET consumed_at = ? WHERE id = ?").bind(now(), row.id),
    db.prepare("UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?").bind(now(), now(), user.id),
  ]);
  const reward = await grantSignupReward(db, user.id, settings);
  return json({ ok: true, reward });
}

export async function resendVerification(req: Request, env: Env): Promise<Response> {
  const db = env.DB;
  const body = await readJson(req);
  const email = normEmail(body.email);
  await rateLimit(db, `resend:${email}`, 3, 900);
  const user = await db.prepare("SELECT id, email_verified_at FROM users WHERE email = ? AND status = 'active'").bind(email).first<{ id: string; email_verified_at: number | null }>();
  if (user && !user.email_verified_at) {
    const code = await issueCode(env, db, user.id, "verify");
    await deliverCode(env, email, code, "verify");
  }
  return json({ ok: true, message: "If this account needs verification, a new code has been sent." });
}

export async function login(req: Request, env: Env): Promise<Response> {
  const db = env.DB;
  const body = await readJson(req);
  const email = normEmail(body.email);
  const password = asString(body.password, "Password", 1, 200)!;
  const ip = clientIp(req);
  const ua = req.headers.get("user-agent") ?? "";
  await rateLimit(db, `login:ip:${ip}`, 30, 900);
  await rateLimit(db, `login:email:${email}`, 20, 900);
  const user = await db
    .prepare("SELECT id, password_hash, status, email_verified_at, failed_logins, locked_until FROM users WHERE email = ?")
    .bind(email)
    .first<{ id: string; password_hash: string; status: string; email_verified_at: number | null; failed_logins: number; locked_until: number | null }>();
  const fail = async () => {
    if (user) {
      const failed = user.failed_logins + 1;
      const lockedUntil = failed >= MAX_FAILED_LOGINS ? now() + LOCK_MS : null;
      await db.batch([
        db.prepare("UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?").bind(failed >= MAX_FAILED_LOGINS ? 0 : failed, lockedUntil, user.id),
        db.prepare("INSERT INTO login_events (user_id, email_attempt, success, ip, user_agent, created_at) VALUES (?, ?, 0, ?, ?, ?)").bind(user.id, email, ip, ua.slice(0, 300), now()),
      ]);
    }
    throw new HttpError(401, "Email or password is incorrect.", "BAD_CREDENTIALS");
  };
  if (!user) {
    await hashPassword(password);
    throw new HttpError(401, "Email or password is incorrect.", "BAD_CREDENTIALS");
  }
  if (user.locked_until && user.locked_until > now()) {
    throw new HttpError(423, "Too many failed attempts. Try again in 15 minutes or reset your password.", "ACCOUNT_LOCKED");
  }
  if (!(await verifyPassword(password, user.password_hash))) return fail();
  if (user.status === "suspended") throw new HttpError(403, "This account is suspended.", "ACCOUNT_SUSPENDED");
  if (user.status !== "active") throw new HttpError(401, "Email or password is incorrect.", "BAD_CREDENTIALS");
  const settings = await getSettings(db);
  if (b(settings, "email_verification_required") && !user.email_verified_at) {
    throw new HttpError(403, "Verify your email before signing in.", "EMAIL_NOT_VERIFIED");
  }
  const { token, expiresAt } = await createSession(db, env, user.id, ip, ua);
  await db.batch([
    db.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?").bind(now(), user.id),
    db.prepare("INSERT INTO login_events (user_id, email_attempt, success, ip, user_agent, created_at) VALUES (?, ?, 1, ?, ?, ?)").bind(user.id, email, ip, ua.slice(0, 300), now()),
  ]);
  return json({ ok: true }, 200, {
    "set-cookie": sessionCookie(req, token, expiresAt),
  });
}

export function sessionCookie(req: Request, token: string, expiresAt: number): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  const maxAge = Math.max(0, Math.floor((expiresAt - now()) / 1000));
  return `oddly_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearCookie(req: Request): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `oddly_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export async function logout(req: Request, env: Env): Promise<Response> {
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(/(?:^|;\s*)oddly_session=([^;]+)/);
  if (m) {
    const sid = await sessionIdFor(env, decodeURIComponent(m[1]));
    await env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?").bind(now(), sid).run();
  }
  return json({ ok: true }, 200, { "set-cookie": clearCookie(req) });
}

export async function forgotPassword(req: Request, env: Env): Promise<Response> {
  const db = env.DB;
  const body = await readJson(req);
  const email = normEmail(body.email);
  await rateLimit(db, `forgot:ip:${clientIp(req)}`, 10, 3600);
  await rateLimit(db, `forgot:email:${email}`, 3, 3600);
  const user = await db.prepare("SELECT id FROM users WHERE email = ? AND status = 'active'").bind(email).first<{ id: string }>();
  if (user) {
    const code = await issueCode(env, db, user.id, "reset");
    await deliverCode(env, email, code, "reset");
  }
  return json({ ok: true, message: "If an account exists for that email, a reset code has been sent." });
}

export async function resetPassword(req: Request, env: Env): Promise<Response> {
  const db = env.DB;
  const body = await readJson(req);
  const email = normEmail(body.email);
  const code = asString(body.code, "Code", 6, 6)!;
  const password = passwordRule(body.password);
  const user = await db.prepare("SELECT id FROM users WHERE email = ? AND status = 'active'").bind(email).first<{ id: string }>();
  if (!user) throw new HttpError(400, "That code is invalid or has expired.", "CODE_INVALID");
  const row = await db
    .prepare("SELECT id, code_hash, attempts, expires_at FROM email_codes WHERE user_id = ? AND purpose = 'reset' AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1")
    .bind(user.id)
    .first<{ id: string; code_hash: string; attempts: number; expires_at: number }>();
  if (!row || row.expires_at < now() || row.attempts >= MAX_CODE_ATTEMPTS) {
    throw new HttpError(400, "That code is invalid or has expired. Request a new code.", "CODE_INVALID");
  }
  await db.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?").bind(row.id).run();
  const expected = await hmacHex(env.SESSION_SECRET, `reset:${user.id}:${code}`);
  if (expected !== row.code_hash) throw new HttpError(400, "That code is invalid or has expired.", "CODE_INVALID");
  const hash = await hashPassword(password);
  await db.batch([
    db.prepare("UPDATE email_codes SET consumed_at = ? WHERE id = ?").bind(now(), row.id),
    db.prepare("UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?").bind(hash, now(), user.id),
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(now(), user.id),
    notifyStmt(db, user.id, "SECURITY", "Password changed", "Your password was reset and all sessions were signed out.", "/account"),
  ]);
  return json({ ok: true });
}

export async function changePassword(req: Request, env: Env, user: SessionUser): Promise<Response> {
  const db = env.DB;
  const body = await readJson(req);
  const current = asString(body.currentPassword, "Current password", 1, 200)!;
  const next = passwordRule(body.newPassword);
  const row = await db.prepare("SELECT password_hash FROM users WHERE id = ?").bind(user.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(current, row.password_hash))) {
    throw new HttpError(400, "Current password is incorrect.", "BAD_CREDENTIALS");
  }
  const hash = await hashPassword(next);
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(hash, now(), user.id),
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(now(), user.id),
    notifyStmt(db, user.id, "SECURITY", "Password changed", "Your password was changed. Other sessions were signed out.", "/account"),
  ]);
  return json({ ok: true, message: "Password changed. Please sign in again." }, 200, { "set-cookie": clearCookie(req) });
}

export async function listSessions(env: Env, user: SessionUser, req: Request): Promise<Response> {
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(/(?:^|;\s*)oddly_session=([^;]+)/);
  const current = m ? await sessionIdFor(env, decodeURIComponent(m[1])) : "";
  const rows = await env.DB.prepare(
    "SELECT id, created_at, expires_at, last_seen_at, ip, user_agent FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC LIMIT 50"
  ).bind(user.id, now()).all();
  return json({
    sessions: (rows.results ?? []).map((r: any) => ({
      id: r.id.slice(0, 12),
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      ip: r.ip,
      userAgent: r.user_agent,
      current: r.id === current,
    })),
  });
}

export async function revokeSession(env: Env, user: SessionUser, sessionPrefix: string): Promise<Response> {
  if (!/^[A-Za-z0-9_-]{12}$/.test(sessionPrefix)) throw new HttpError(400, "Session not found.", "NOT_FOUND");
  const res = await env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND substr(id, 1, 12) = ?")
    .bind(now(), user.id, sessionPrefix)
    .run();
  if (!res.meta.changes) throw new HttpError(404, "Session not found.", "NOT_FOUND");
  return json({ ok: true });
}

export async function loginHistory(env: Env, user: SessionUser): Promise<Response> {
  const rows = await env.DB.prepare(
    "SELECT success, ip, user_agent, created_at FROM login_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
  ).bind(user.id).all();
  return json({ events: rows.results ?? [] });
}

export async function deleteAccount(req: Request, env: Env, user: SessionUser): Promise<Response> {
  const db = env.DB;
  const body = await readJson(req);
  const password = asString(body.password, "Password", 1, 200)!;
  const row = await db.prepare("SELECT password_hash FROM users WHERE id = ?").bind(user.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    throw new HttpError(400, "Password is incorrect.", "BAD_CREDENTIALS");
  }
  const open = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM orders WHERE user_id = ? AND status IN ('OPEN','PARTIAL')) AS orders,
              (SELECT COUNT(*) FROM positions WHERE user_id = ? AND shares > 0) AS positions,
              (SELECT available_units + reserved_units FROM balances WHERE user_id = ?) AS bal`
    )
    .bind(user.id, user.id, user.id)
    .first<{ orders: number; positions: number; bal: number }>();
  if (!open || open.orders > 0 || open.positions > 0) {
    throw new HttpError(409, "Cancel open orders and close positions before deleting your account.", "ACCOUNT_HAS_ACTIVITY");
  }
  if (open.bal > 0) {
    throw new HttpError(409, "Withdraw or transfer your remaining credits before deleting your account.", "ACCOUNT_HAS_BALANCE");
  }
  await db.batch([
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ?").bind(now(), user.id),
    db
      .prepare(
        "UPDATE users SET status = 'deleted', email = 'deleted+' || id || '@deleted.invalid', username = NULL, display_name = NULL, bio = NULL, avatar_media_id = NULL, password_hash = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?"
      )
      .bind(now(), now(), user.id),
  ]);
  return json({ ok: true }, 200, { "set-cookie": clearCookie(req) });
}

export async function requireUser(env: Env, user: SessionUser | null): Promise<SessionUser> {
  if (!user) throw new HttpError(401, "Sign in to continue.", "UNAUTHENTICATED");
  if (user.status !== "active") throw new HttpError(403, "This account cannot perform this action.", "ACCOUNT_RESTRICTED");
  if (!user.email_verified_at) {
    // The platform setting decides. When an administrator has turned email
    // verification off, unverified accounts may sign in and use the platform;
    // when it is on, they must finish verification first.
    const settings = await getSettings(env.DB);
    if (b(settings, "email_verification_required")) {
      throw new HttpError(403, "Verify your email to continue.", "EMAIL_NOT_VERIFIED");
    }
  }
  return user;
}

export async function currentUserOrNull(env: Env, req: Request) {
  return currentUser(env.DB, env, req);
}

export { DEFAULTS, s, n };
