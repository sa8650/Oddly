/**
 * Oddly backend — authentication endpoints.
 * Routes: register, verify-otp, resend-otp, login, logout, me, forgot, reset.
 */

import { Env, Ctx, now, uuid, intEnv, getRow, run } from "../_lib/core.ts";
import {
  ApiError,
  json,
  ok,
  readJson,
  email as validateEmail,
  str,
} from "../_lib/http.ts";
import {
  hashPassword,
  verifyPassword,
} from "../_lib/crypto.ts";
import {
  genUserId,
  createSession,
  sessionCookie,
  expiredSessionCookie,
  requireUser,
  recordActivity,
  createOtp,
  verifyOtp,
} from "../_lib/auth.ts";
import { sendEmail, otpEmailBody } from "../_lib/email.ts";
import { getSetting, getSettingFlag } from "../_lib/settings.ts";
import { get, post } from "../_lib/router.ts";

const SESSION_TTL = (env: Env) => intEnv(env.TOKEN_TTL_SECONDS, 2592000);
const OTP_TTL = (env: Env) => intEnv(env.OTP_TTL_SECONDS, 600);

function publicUserRow(u: any) {
  return {
    user_id: u.user_id,
    email: u.email,
    email_verified: !!u.email_verified,
    status: u.status,
    role: u.admin_role || null,
  };
}

async function issueSession(ctx: Ctx, user_id: string): Promise<Response> {
  const token = await createSession(ctx.env, user_id, ctx.ip, ctx.request.headers.get("user-agent") || "", SESSION_TTL(ctx.env));
  await run(ctx.env.DB, "UPDATE users SET last_login_at = ?, last_login_ip = ?, login_count = login_count + 1 WHERE user_id = ?", [now(), ctx.ip, user_id]);
  await recordActivity(ctx.env.DB, user_id, "login", { ip: ctx.ip }, ctx.ip);
  const body = await buildMe(ctx.env, user_id);
  return ok(body, { "set-cookie": sessionCookie(token, SESSION_TTL(ctx.env)) });
}

/** Build the full /me payload (profile + balance + notification settings). */
export async function buildMe(env: Env, user_id: string): Promise<any> {
  const user = await getRow(env.DB, "SELECT user_id, email, email_verified, status FROM users WHERE user_id = ?", [user_id]);
  const profile = await getRow(env.DB, "SELECT * FROM user_profiles WHERE user_id = ?", [user_id]);
  const balance = await getRow(env.DB, "SELECT balance, total_earned, total_spent, lifetime_volume FROM user_balances WHERE user_id = ?", [user_id]);
  const admin = await getRow(env.DB, "SELECT role FROM admin_users WHERE user_id = ?", [user_id]);
  const notif = await getRow(env.DB, "SELECT * FROM user_notification_settings WHERE user_id = ?", [user_id]);
  return {
    user: publicUserRow({ ...user, admin_role: admin?.role }),
    profile: profile
      ? {
          displayName: profile.display_name,
          username: profile.username,
          bio: profile.bio,
          avatarUrl: profile.avatar_url,
          bannerUrl: profile.banner_url,
          location: profile.location,
          website: profile.website,
          privacyProfile: profile.privacy_profile,
          privacyActivity: profile.privacy_activity,
        }
      : null,
    balance: balance
      ? {
          available: balance.balance,
          totalEarned: balance.total_earned,
          totalSpent: balance.total_spent,
          lifetimeVolume: balance.lifetime_volume,
        }
      : { available: 0, totalEarned: 0, totalSpent: 0, lifetimeVolume: 0 },
    notifications: notif
      ? {
          inapp: !!notif.inapp_enabled,
          emailOrderExecuted: !!notif.email_order_executed,
          emailMarketResolved: !!notif.email_market_resolved,
          emailCommentReply: !!notif.email_comment_reply,
          emailTransferReceived: !!notif.email_transfer_received,
          emailAnnouncements: !!notif.email_announcements,
          emailMarketing: !!notif.email_marketing,
        }
      : null,
    role: admin?.role || null,
  };
}

// ── REGISTER ────────────────────────────────────────────────────────────────
post("/auth/register", async (ctx: Ctx) => {
  const regEnabled = await getSettingFlag(ctx.env.DB, "registration_enabled", true);
  if (!regEnabled) throw new ApiError(403, "registration_disabled", "Registration is currently disabled");

  const body = await readJson(ctx.request);
  const email = validateEmail(body.email);
  const password = str(body.password, { min: 8, max: 200, field: "password", required: true });
  const displayName = str(body.displayName || body.display_name, { min: 1, max: 60, field: "displayName", required: true });
  const username = str(body.username, { min: 3, max: 30, field: "username", required: true })
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, "");
  if (!username) throw new ApiError(400, "bad_username", "Username must contain letters/numbers");
  if (!/[a-z]/.test(username)) throw new ApiError(400, "bad_username", "Username must include a letter");

  const existing = await getRow(ctx.env.DB, "SELECT user_id FROM users WHERE email = ?", [email]);
  if (existing) throw new ApiError(409, "email_taken", "An account with this email already exists");
  const existingUser = await getRow(ctx.env.DB, "SELECT user_id FROM user_profiles WHERE username = ?", [username]);
  if (existingUser) throw new ApiError(409, "username_taken", "That username is taken");

  const { hash, salt } = await hashPassword(password);
  const user_id = await genUserId(ctx.env.DB);
  const { hash: pwHash, salt: pwSalt } = { hash, salt };

  const signupEnabled = await getSettingFlag(ctx.env.DB, "signup_credits_enabled", true);
  let signupAmount = 1000;
  const dbAmt = await getSetting(ctx.env.DB, "default_signup_credits");
  if (dbAmt) signupAmount = intEnv(dbAmt, 1000);
  if (ctx.env.DEFAULT_SIGNUP_CREDITS) signupAmount = intEnv(ctx.env.DEFAULT_SIGNUP_CREDITS, signupAmount);
  const credits = signupEnabled ? Math.max(0, signupAmount) : 0;

  const stmts: any[] = [];
  stmts.push(
    ctx.env.DB
      .prepare(
        `INSERT INTO users (user_id, email, password_hash, password_salt, status, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', 0, ?, ?)`
      )
      .bind(user_id, email, pwHash, pwSalt, now(), now())
  );
  stmts.push(
    ctx.env.DB
      .prepare(
        `INSERT INTO user_profiles (user_id, display_name, username, bio, privacy_profile, privacy_activity, created_at, updated_at)
         VALUES (?, ?, ?, '', 'public', 'public', ?, ?)`
      )
      .bind(user_id, displayName, username, now(), now())
  );
  stmts.push(
    ctx.env.DB
      .prepare("INSERT INTO user_balances (user_id, balance, total_earned, total_spent, lifetime_volume, updated_at, created_at) VALUES (?, ?, 0, 0, 0, ?, ?)")
      .bind(user_id, credits, now(), now())
  );
  stmts.push(
    ctx.env.DB
      .prepare(
        `INSERT INTO user_notification_settings (user_id, inapp_enabled, email_order_executed, email_market_resolved, email_comment_reply, email_transfer_received, email_announcements, email_marketing, created_at, updated_at)
         VALUES (?, 1, 1, 1, 1, 1, 1, 0, ?, ?)`
      )
      .bind(user_id, now(), now())
  );
  if (credits > 0) {
    const txnId = uuid();
    stmts.push(
      ctx.env.DB
        .prepare(
          `INSERT INTO credit_ledger (txn_id, user_id, type, amount, prev_balance, new_balance, status, description, created_at)
           VALUES (?, ?, 'signup_reward', ?, 0, ?, 'completed', ?, ?)`
        )
        .bind(txnId, user_id, credits, credits, `Welcome bonus of ${credits} credits`, now())
    );
    stmts.push(
      ctx.env.DB
        .prepare("INSERT INTO notifications (id, user_id, type, title, body, created_at) VALUES (?, ?, 'signup_reward', ?, ?, ?)")
        .bind(uuid(), user_id, "You received signup credits!", `Your account was credited with ${credits} virtual credits.`, now())
    );
  }
  await ctx.env.DB.batch(stmts);

  // Send verification OTP.
  const otp = await createOtp(ctx.env, { user_id, email, purpose: "signup", ttlSeconds: OTP_TTL(ctx.env) });
  const mail = await sendEmail(ctx.env, {
    to: email,
    subject: "Verify your Oddly account",
    body: otpEmailBody(otp.code, "signup"),
  });

  return ok({
    user_id,
    email_verified: false,
    signup_credits: credits,
    dev_otp: ctx.env.ENVIRONMENT !== "production" ? otp.code : undefined,
    email_preview: ctx.env.ENVIRONMENT !== "production" && mail.preview ? mail.preview : undefined,
  });
});

// ── VERIFY OTP (signup) ───────────────────────────────────────────────────────
post("/auth/verify-otp", async (ctx: Ctx) => {
  const body = await readJson(ctx.request);
  const email = validateEmail(body.email);
  const code = str(body.code, { min: 4, max: 12, field: "code", required: true });
  const okOtp = await verifyOtp(ctx.env.DB, { email, purpose: "signup", code });
  if (!okOtp) throw new ApiError(400, "invalid_otp", "Invalid or expired verification code");
  const user = await getRow(ctx.env.DB, "SELECT user_id FROM users WHERE email = ?", [email]);
  if (!user) throw new ApiError(404, "user_not_found", "User not found");
  await run(ctx.env.DB, "UPDATE users SET email_verified = 1, updated_at = ? WHERE user_id = ?", [now(), user.user_id]);
  // Auto-login after verification.
  return issueSession(ctx, user.user_id);
});

// ── RESEND OTP ───────────────────────────────────────────────────────────────
post("/auth/resend-otp", async (ctx: Ctx) => {
  const body = await readJson(ctx.request);
  const email = validateEmail(body.email);
  const purpose = str(body.purpose || "signup", { max: 20 });
  if (purpose !== "signup" && purpose !== "email_change") {
    throw new ApiError(400, "bad_purpose", "Invalid OTP purpose");
  }
  const user = await getRow(ctx.env.DB, "SELECT user_id FROM users WHERE email = ?", [email]);
  if (!user) throw new ApiError(404, "user_not_found", "No account with that email");
  const otp = await createOtp(ctx.env, { user_id: user.user_id, email, purpose, ttlSeconds: OTP_TTL(ctx.env) });
  const mail = await sendEmail(ctx.env, { to: email, subject: "Your Oddly code", body: otpEmailBody(otp.code, purpose) });
  return ok({
    sent: true,
    dev_otp: ctx.env.ENVIRONMENT !== "production" ? otp.code : undefined,
    email_preview: ctx.env.ENVIRONMENT !== "production" && mail.preview ? mail.preview : undefined,
  });
});

// ── LOGIN ────────────────────────────────────────────────────────────────────
post("/auth/login", async (ctx: Ctx) => {
  const body = await readJson(ctx.request);
  const email = validateEmail(body.email);
  const password = str(body.password, { min: 1, max: 200, field: "password", required: true });
  const user = await getRow(ctx.env.DB, "SELECT * FROM users WHERE email = ? AND status != 'deleted'", [email]);
  if (!user) throw new ApiError(401, "invalid_credentials", "Incorrect email or password");
  if (user.status === "suspended") throw new ApiError(403, "suspended", "This account has been suspended");
  const valid = await verifyPassword(password, user.password_hash, user.password_salt);
  if (!valid) throw new ApiError(401, "invalid_credentials", "Incorrect email or password");
  return issueSession(ctx, user.user_id);
});

// ── LOGOUT ───────────────────────────────────────────────────────────────────
post("/auth/logout", async (ctx: Ctx) => {
  const token = ctx.request.headers.get("cookie");
  // Best-effort revoke: parse jti from cookie.
  const cookie = token || "";
  const m = cookie.match(/oddly_session=([^;]+)/);
  if (m) {
    try {
      const payload = JSON.parse(atob(m[1].split(".")[1]));
      await run(ctx.env.DB, "UPDATE user_sessions SET revoked_at = ? WHERE id = ?", [now(), payload.jti]);
    } catch {
      /* ignore */
    }
  }
  return json({ ok: true }, 200, { "set-cookie": expiredSessionCookie() });
});

// ── ME ───────────────────────────────────────────────────────────────────────
get("/auth/me", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const me = await buildMe(ctx.env, u.user_id);
  return ok(me);
}, "user");

// ── FORGOT PASSWORD ──────────────────────────────────────────────────────────
post("/auth/forgot", async (ctx: Ctx) => {
  const body = await readJson(ctx.request);
  const email = validateEmail(body.email);
  const user = await getRow(ctx.env.DB, "SELECT user_id FROM users WHERE email = ? AND status != 'deleted'", [email]);
  // Always return success to avoid user enumeration.
  if (user) {
    const otp = await createOtp(ctx.env, { user_id: user.user_id, email, purpose: "reset", ttlSeconds: OTP_TTL(ctx.env) });
    const mail = await sendEmail(ctx.env, { to: email, subject: "Reset your Oddly password", body: otpEmailBody(otp.code, "reset") });
    return ok({
      sent: true,
      dev_otp: ctx.env.ENVIRONMENT !== "production" ? otp.code : undefined,
      email_preview: ctx.env.ENVIRONMENT !== "production" && mail.preview ? mail.preview : undefined,
    });
  }
  return ok({ sent: true });
});

// ── RESET PASSWORD ───────────────────────────────────────────────────────────
post("/auth/reset", async (ctx: Ctx) => {
  const body = await readJson(ctx.request);
  const email = validateEmail(body.email);
  const code = str(body.code, { min: 4, max: 12, field: "code", required: true });
  const password = str(body.password, { min: 8, max: 200, field: "password", required: true });
  const user = await getRow(ctx.env.DB, "SELECT user_id FROM users WHERE email = ? AND status != 'deleted'", [email]);
  if (!user) throw new ApiError(404, "user_not_found", "No account with that email");
  const okOtp = await verifyOtp(ctx.env.DB, { email, purpose: "reset", code });
  if (!okOtp) throw new ApiError(400, "invalid_otp", "Invalid or expired reset code");
  const { hash, salt } = await hashPassword(password);
  await run(ctx.env.DB, "UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE user_id = ?", [hash, salt, now(), user.user_id]);
  await run(ctx.env.DB, "UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [now(), user.user_id]);
  return ok({ reset: true });
});

// ── CHANGE PASSWORD (authenticated) ──────────────────────────────────────────
post("/auth/change-password", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  const body = await readJson(ctx.request);
  const current = str(body.currentPassword, { min: 1, max: 200, field: "currentPassword", required: true });
  const next = str(body.newPassword, { min: 8, max: 200, field: "newPassword", required: true });
  const user = await getRow(ctx.env.DB, "SELECT * FROM users WHERE user_id = ?", [u.user_id]);
  if (!user) throw new ApiError(404, "user_not_found", "User not found");
  if (!(await verifyPassword(current, user.password_hash, user.password_salt))) {
    throw new ApiError(400, "invalid_current", "Current password is incorrect");
  }
  const { hash, salt } = await hashPassword(next);
  await run(ctx.env.DB, "UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE user_id = ?", [hash, salt, now(), u.user_id]);
  return ok({ changed: true });
}, "user");

// ── One-time admin bootstrap ─────────────────────────────────────────────────
// Only works when ADMIN_BOOTSTRAP_TOKEN is configured AND no admin exists yet.
post("/auth/bootstrap", async (ctx: Ctx) => {
  const expected = (ctx.env.ADMIN_BOOTSTRAP_TOKEN || "").trim();
  if (!expected || expected === "REPLACE_WITH_YOUR_BOOTSTRAP_TOKEN") {
    throw new ApiError(403, "bootstrap_unconfigured", "Bootstrap is not configured");
  }
  const body = await readJson(ctx.request);
  const token = str(body.token, { required: true, field: "token" });
  if (token !== expected) throw new ApiError(403, "invalid_token", "Invalid bootstrap token");

  const existingAdmin = await getRow(ctx.env.DB, "SELECT user_id FROM admin_users LIMIT 1");
  if (existingAdmin) throw new ApiError(403, "already_bootstrapped", "An admin already exists — bootstrap is closed");

  const email = validateEmail(body.email);
  const password = str(body.password, { min: 8, max: 200, field: "password", required: true });
  const displayName = str(body.displayName || body.display_name, { min: 1, max: 60, field: "displayName", required: true });
  const username = str(body.username, { required: true, min: 3, max: 30, field: "username" }).toLowerCase().replace(/[^a-z0-9_.]/g, "");

  const existing = await getRow(ctx.env.DB, "SELECT user_id FROM users WHERE email = ?", [email]);
  if (existing) throw new ApiError(409, "email_taken", "An account with this email already exists");
  const existingUser = await getRow(ctx.env.DB, "SELECT user_id FROM user_profiles WHERE username = ?", [username]);
  if (existingUser) throw new ApiError(409, "username_taken", "That username is taken");

  const { hash, salt } = await hashPassword(password);
  const user_id = await genUserId(ctx.env.DB);
  const nowTs = now();

  const stmts: any[] = [];
  stmts.push(
    ctx.env.DB
      .prepare(
        `INSERT INTO users (user_id, email, password_hash, password_salt, status, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', 1, ?, ?)`
      )
      .bind(user_id, email, hash, salt, nowTs, nowTs)
  );
  stmts.push(
    ctx.env.DB
      .prepare(
        `INSERT INTO user_profiles (user_id, display_name, username, bio, privacy_profile, privacy_activity, created_at, updated_at)
         VALUES (?, ?, ?, '', 'public', 'public', ?, ?)`
      )
      .bind(user_id, displayName, username, nowTs, nowTs)
  );
  stmts.push(
    ctx.env.DB
      .prepare("INSERT INTO user_balances (user_id, balance, total_earned, total_spent, lifetime_volume, updated_at, created_at) VALUES (?, 0, 0, 0, 0, ?, ?)")
      .bind(user_id, nowTs, nowTs)
  );
  stmts.push(
    ctx.env.DB
      .prepare(
        `INSERT INTO user_notification_settings (user_id, inapp_enabled, email_order_executed, email_market_resolved, email_comment_reply, email_transfer_received, email_announcements, email_marketing, created_at, updated_at)
         VALUES (?, 1, 1, 1, 1, 1, 1, 0, ?, ?)`
      )
      .bind(user_id, nowTs, nowTs)
  );
  stmts.push(
    ctx.env.DB
      .prepare("INSERT INTO admin_users (user_id, role, created_by, created_at) VALUES (?, 'super_admin', NULL, ?)")
      .bind(user_id, nowTs)
  );
  await ctx.env.DB.batch(stmts);

  return issueSession(ctx, user_id);
});
