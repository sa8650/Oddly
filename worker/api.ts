import type { Env } from "./env";
import { currentUser, adminContext, getSettings, b, requirePermission, AdminContext } from "./db";
import { HttpError, json, errorResponse, readJson, clientIp, asInt } from "./lib";
import * as auth from "./auth";
import * as users from "./users";
import * as markets from "./markets";
import * as trading from "./trading";
import * as wallet from "./wallet";
import * as social from "./social";
import * as payments from "./payments";
import * as admin from "./admin";
import * as media from "./media";
import type { SessionUser } from "./db";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export async function handleApi(request: Request, env: Env): Promise<Response> {
  try {
    return await route(request, env);
  } catch (err) {
    return errorResponse(err);
  }
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  const ip = clientIp(request);

  if (!SAFE_METHODS.has(method)) {
    if (request.headers.get("x-oddly-request") !== "1") throw new HttpError(403, "Missing request header.", "CSRF");
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin && origin !== env.APP_ORIGIN) throw new HttpError(403, "Cross-origin request blocked.", "CSRF");
  }

  if (path === "/api/health") {
    let dbOk = false;
    try {
      await env.DB.prepare("SELECT 1 FROM platform_settings LIMIT 1").run();
      dbOk = true;
    } catch {
      dbOk = false;
    }
    return json({ ok: dbOk, db: dbOk, time: Date.now() }, dbOk ? 200 : 503);
  }
  if (path === "/api/settings/public" && method === "GET") {
    const s = await getSettings(env.DB);
    return json({
      settings: {
        siteName: s.site_name,
        defaultLanguage: s.default_language,
        maintenanceMode: b(s, "maintenance_mode"),
        registrationEnabled: b(s, "registration_enabled"),
        transfersEnabled: b(s, "transfers_enabled"),
        emailVerificationRequired: b(s, "email_verification_required"),
        signupRewardEnabled: b(s, "signup_reward_enabled"),
        signupRewardCredits: s.signup_reward_credits,
        commentsEnabled: b(s, "comments_enabled"),
        paymentOperationsEnabled: env.PAYMENT_OPERATIONS_ENABLED === "true",
        defaultTheme: s.default_theme ?? "system",
        brandAccentColor: s.brand_accent_color ?? "#3D7BF6",
        siteLogoUrl: s.site_logo_url ?? "",
        announcement: s.site_announcement ?? "",
      },
    });
  }
  if (path === "/api/setup/status" && method === "GET") {
    return admin.setupStatus(env);
  }
  if (path === "/api/setup/bootstrap-admin" && method === "POST") {
    return admin.bootstrapSuperadmin(env, request, await readJson(request), ip);
  }

  const user: SessionUser | null = await currentUser(env.DB, env, request);
  const ctx: AdminContext | null = user ? await adminContext(env.DB, user.id) : null;

  const settings = await getSettings(env.DB);
  if (b(settings, "maintenance_mode") && !path.startsWith("/api/admin") && path !== "/api/auth/login" && path !== "/api/auth/me") {
    if (!ctx) throw new HttpError(503, "Oddly is under maintenance. Please check back shortly.", "MAINTENANCE");
  }

  // ---------- Auth ----------
  if (path === "/api/auth/register" && method === "POST") return auth.register(request, env);
  if (path === "/api/auth/verify" && method === "POST") return auth.verifyEmail(request, env);
  if (path === "/api/auth/resend-verification" && method === "POST") return auth.resendVerification(request, env);
  if (path === "/api/auth/login" && method === "POST") return auth.login(request, env);
  if (path === "/api/auth/logout" && method === "POST") return auth.logout(request, env);
  if (path === "/api/auth/forgot" && method === "POST") return auth.forgotPassword(request, env);
  if (path === "/api/auth/reset" && method === "POST") return auth.resetPassword(request, env);
  if (path === "/api/auth/me" && method === "GET") {
    if (!user) {
      // Distinguish "never signed in" (200, user:null) from "a session cookie was
      // presented but the server confirms it is invalid, expired or revoked"
      // (401 SESSION_INVALID + cleared cookie). Only the latter may make the
      // frontend drop a locally-held session; see src/lib/auth-state.ts.
      const presented = /(?:^|;\s*)oddly_session=([^;]+)/.test(request.headers.get("cookie") ?? "");
      if (presented) {
        return json(
          { error: { code: "SESSION_INVALID", message: "Your session has expired or was revoked. Sign in again." } },
          401,
          { "set-cookie": auth.clearCookie(request) }
        );
      }
      return json({ user: null });
    }
    // The session is valid. A wallet-summary failure must never fail /me or make
    // the client believe the session is gone: return the user with wallet:null.
    let walletData: unknown = null;
    try {
      const w = await wallet.myWallet(env, user);
      walletData = ((await w.json()) as any).wallet ?? null;
    } catch (e) {
      console.error("me wallet lookup failed", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    }
    return json({
      user: {
        publicId: user.public_id,
        email: user.email,
        username: user.username,
        displayName: user.display_name,
        avatarUrl: user.avatar_media_id ? `/api/media/${user.avatar_media_id}` : null,
        emailVerified: !!user.email_verified_at,
        status: user.status,
        tradingRestricted: !!user.trading_restricted,
        transfersRestricted: !!user.transfers_restricted,
        adminRole: ctx?.role ?? null,
        adminPermissions: ctx ? [...ctx.permissions] : [],
      },
      wallet: walletData,
    });
  }

  // ---------- Account ----------
  if (path === "/api/account/profile") {
    const me = requireSession(user);
    if (method === "GET") return users.getProfile(env, me);
    if (method === "PATCH") return users.updateProfile(request, env, me);
  }
  if (path === "/api/account/password" && method === "POST") return auth.changePassword(request, env, requireSession(user));
  if (path === "/api/account/sessions" && method === "GET") return auth.listSessions(env, requireSession(user), request);
  const sessMatch = path.match(/^\/api\/account\/sessions\/([^/]+)$/);
  if (sessMatch && method === "DELETE") return auth.revokeSession(env, requireSession(user), sessMatch[1]);
  if (path === "/api/account/logins" && method === "GET") return auth.loginHistory(env, requireSession(user));
  if (path === "/api/account/delete" && method === "POST") return auth.deleteAccount(request, env, requireSession(user));
  if (path === "/api/users/search" && method === "GET") return users.searchUsers(env, url.searchParams.get("publicId") ?? "");
  const profileMatch = path.match(/^\/api\/users\/(\d{8})$/);
  if (profileMatch && method === "GET") return users.publicProfile(env, profileMatch[1], user);

  // ---------- Categories & markets ----------
  if (path === "/api/categories" && method === "GET") {
    const rows = await env.DB.prepare("SELECT slug, name FROM categories WHERE enabled = 1 ORDER BY sort_order").all();
    return json({ categories: rows.results ?? [] });
  }
  if (path === "/api/markets" && method === "GET") return markets.listMarkets(env, url);
  if (path === "/api/markets" && method === "POST") {
    return markets.createMarket(env, requireAdmin(ctx), requireSession(user), await readJson(request), ip);
  }
  const marketSub = path.match(/^\/api\/markets\/([^/]+)\/(book|trades|history|quote|orders|comments|dispute)$/);
  if (marketSub) {
    const [, marketId, sub] = marketSub;
    if (sub === "book" && method === "GET") return trading.getBook(env, marketId);
    if (sub === "trades" && method === "GET") return trading.listMarketTrades(env, marketId);
    if (sub === "history" && method === "GET") return markets.marketHistory(env, marketId, url);
    if (sub === "quote" && method === "GET") return trading.quoteOrder(env, marketId, url);
    if (sub === "orders" && method === "POST") return trading.placeOrder(env, await requireUserE(env, user), marketId, await readJson(request));
    if (sub === "comments" && method === "GET") return social.listComments(env, marketId, url, user, ctx);
    if (sub === "comments" && method === "POST") return social.createComment(env, await requireUserE(env, user), marketId, await readJson(request));
    if (sub === "dispute" && method === "POST") return social.openDispute(env, await requireUserE(env, user), marketId, await readJson(request));
  }
  const marketAdmin = path.match(/^\/api\/admin\/markets\/([^/]+)\/(transition|compliance|resolve|settle|trades)$/);
  if (marketAdmin) {
    const [, marketId, sub] = marketAdmin;
    const a = requireAdmin(ctx);
    const me = requireSession(user);
    if (sub === "transition" && method === "POST") return markets.transitionMarket(env, a, me, marketId, await readJson(request), ip);
    if (sub === "compliance" && method === "POST") return markets.complianceReview(env, a, me, marketId, await readJson(request), ip);
    if (sub === "resolve" && method === "POST") return markets.resolveMarket(env, a, me, marketId, await readJson(request), ip);
    if (sub === "settle" && method === "POST") return markets.settleMarketStep(env, a, me, marketId, ip);
    if (sub === "trades" && method === "GET") return markets.adminMarketTrades(env, a, marketId);
  }
  const orderCancel = path.match(/^\/api\/orders\/([^/]+)\/cancel$/);
  if (orderCancel && method === "POST") return trading.cancelOrder(env, await requireUserE(env, user), orderCancel[1]);

  const marketBySlug = path.match(/^\/api\/markets\/([^/]+)$/);
  if (marketBySlug && method === "GET") return markets.getMarket(env, marketBySlug[1], user, ctx);
  if (marketBySlug && method === "PATCH") {
    return markets.updateMarket(env, requireAdmin(ctx), marketBySlug[1], await readJson(request), ip, requireSession(user).id);
  }

  // ---------- Personal data ----------
  if (path === "/api/me/orders" && method === "GET") return trading.listMyOrders(env, await requireUserE(env, user), url);
  if (path === "/api/me/positions" && method === "GET") return trading.listMyPositions(env, await requireUserE(env, user), url);
  if (path === "/api/me/trades" && method === "GET") return trading.listMyTrades(env, await requireUserE(env, user));
  if (path === "/api/me/wallet" && method === "GET") return wallet.myWallet(env, await requireUserE(env, user));
  if (path === "/api/me/ledger" && method === "GET") return wallet.ledgerHistory(env, (await requireUserE(env, user)).id, url);
  if (path === "/api/me/transfers" && method === "GET") return wallet.myTransfers(env, await requireUserE(env, user));
  if (path === "/api/me/transfers" && method === "POST") return wallet.createTransfer(env, await requireUserE(env, user), await readJson(request));
  if (path === "/api/transfers/lookup" && method === "GET") return wallet.transferLookup(env, url);
  if (path === "/api/notifications" && method === "GET") return social.listNotifications(env, await requireUserE(env, user), url);
  if (path === "/api/notifications/read" && method === "POST") return social.markNotificationsRead(env, await requireUserE(env, user), await readJson(request));
  if (path === "/api/announcements" && method === "GET") return social.listAnnouncements(env);

  const commentMatch = path.match(/^\/api\/comments\/([^/]+)(\/like|\/report)?$/);
  if (commentMatch) {
    const [, id, sub] = commentMatch;
    const me = await requireUserE(env, user);
    if (!sub && method === "PATCH") return social.editComment(env, me, id, await readJson(request));
    if (!sub && method === "DELETE") return social.deleteOwnComment(env, me, id);
    if (sub === "/like" && method === "POST") return social.toggleLike(env, me, id);
    if (sub === "/report" && method === "POST") return social.reportComment(env, me, id, await readJson(request));
  }

  // ---------- Media ----------
  if (path === "/api/media" && method === "POST") return media.uploadMedia(request, env, requireSession(user), ctx);
  const mediaMatch = path.match(/^\/api\/media\/([^/]+)$/);
  if (mediaMatch && method === "GET") return media.serveMedia(env, mediaMatch[1], user, ctx);

  // ---------- Payments (developer-gated) ----------
  if (path === "/api/payments/status" && method === "GET") return payments.paymentStatus(env);
  if (path === "/api/payments/funding" && method === "POST") return payments.createFunding(env, await requireUserE(env, user), await readJson(request));
  if (path === "/api/payments/funding" && method === "GET") return payments.listMyFunding(env, await requireUserE(env, user));
  if (path === "/api/payments/withdrawals" && method === "POST") return payments.createWithdrawal(env, await requireUserE(env, user), await readJson(request));
  if (path === "/api/payments/withdrawals" && method === "GET") return payments.listMyWithdrawals(env, await requireUserE(env, user));

  // ---------- Administration ----------
  if (path.startsWith("/api/admin")) return routeAdmin(request, env, url, path, method, user, ctx, ip);

  throw new HttpError(404, "Endpoint not found.", "NOT_FOUND");
}

async function routeAdmin(
  request: Request,
  env: Env,
  url: URL,
  path: string,
  method: string,
  user: SessionUser | null,
  ctx: AdminContext | null,
  ip: string
): Promise<Response> {
  const me = requireSession(user);
  const a = requireAdmin(ctx);
  if (path === "/api/admin/dashboard" && method === "GET") return admin.dashboard(env, a);
  if (path === "/api/admin/users" && method === "GET") return admin.searchUsers(env, a, url);
  const userMatch = path.match(/^\/api\/admin\/users\/([^/]+)(\/action|\/adjust|\/promo)?$/);
  if (userMatch) {
    const [, id, sub] = userMatch;
    if (!sub && method === "GET") return admin.userDetail(env, a, id);
    if (sub === "/action" && method === "POST") return admin.userAction(env, a, me, id, await readJson(request), ip);
    if (sub === "/adjust" && method === "POST") return wallet.adminAdjust(env, a, me, id, await readJson(request), ip);
    if (sub === "/promo" && method === "POST") return wallet.adminGrantPromo(env, a, me, id, await readJson(request), ip);
  }
  if (path === "/api/admin/markets" && method === "GET") return markets.listAdminMarkets(env, a, url);
  if (path === "/api/admin/markets" && method === "POST") return markets.createMarket(env, a, me, await readJson(request), ip);
  const adminMarket = path.match(/^\/api\/admin\/markets\/([^/]+)$/);
  if (adminMarket && method === "PATCH") return markets.updateMarket(env, a, adminMarket[1], await readJson(request), ip, me.id);
  if (path === "/api/admin/reports" && method === "GET") return social.listReports(env, a);
  const reportMatch = path.match(/^\/api\/admin\/reports\/([^/]+)\/dismiss$/);
  if (reportMatch && method === "POST") return social.dismissReport(env, a, me, reportMatch[1], ip);
  const commentMod = path.match(/^\/api\/admin\/comments\/([^/]+)\/moderate$/);
  if (commentMod && method === "POST") return social.moderateComment(env, a, me, commentMod[1], await readJson(request), ip);
  if (path === "/api/admin/disputes" && method === "GET") return social.listDisputes(env, a);
  const disputeMatch = path.match(/^\/api\/admin\/disputes\/([^/]+)$/);
  if (disputeMatch && method === "POST") return social.handleDispute(env, a, me, disputeMatch[1], await readJson(request), ip);
  if (path === "/api/admin/audit" && method === "GET") return admin.auditLog(env, a, url);
  if (path === "/api/admin/settings" && method === "GET") return admin.getAdminSettings(env, a);
  if (path === "/api/admin/settings" && method === "PATCH") return admin.updateAdminSettings(env, a, me, await readJson(request), ip);
  if (path === "/api/admin/email-config" && method === "GET") return admin.getEmailConfig(env, a);
  if (path === "/api/admin/email-config/api-key" && method === "PUT") return admin.saveEmailApiKey(env, a, me, await readJson(request), ip);
  if (path === "/api/admin/email-config/api-key/clear" && method === "POST") return admin.clearEmailApiKey(env, a, me, await readJson(request), ip);
  if (path === "/api/admin/email-config/sender" && method === "PUT") return admin.saveEmailSender(env, a, me, await readJson(request), ip);
  if (path === "/api/admin/email-config/test" && method === "POST") return admin.sendEmailTest(env, a, me, ip);
  if (path === "/api/admin/categories" && method === "GET") return admin.listCategories(env, a);
  if (path === "/api/admin/categories" && method === "POST") return admin.createCategory(env, a, me, await readJson(request), ip);
  const catMatch = path.match(/^\/api\/admin\/categories\/(\d+)$/);
  if (catMatch && method === "PATCH") return admin.updateCategory(env, a, me, asInt(Number(catMatch[1]), "Category", 1, 1e9), await readJson(request), ip);
  if (path === "/api/admin/admins" && method === "GET") return admin.listAdmins(env, a);
  if (path === "/api/admin/admins" && method === "POST") return admin.upsertAdmin(env, a, me, await readJson(request), ip);
  const adminDisable = path.match(/^\/api\/admin\/admins\/([^/]+)\/disable$/);
  if (adminDisable && method === "POST") return admin.disableAdmin(env, a, me, adminDisable[1], ip);
  if (path === "/api/admin/announcements" && method === "POST") return social.publishAnnouncement(env, a, me, await readJson(request), ip);
  if (path === "/api/admin/payment-methods" && (method === "GET" || method === "POST")) {
    const body = method === "POST" ? await readJson(request) : {};
    return payments.adminPaymentMethods(env, a, me, request, body, ip);
  }
  if (path === "/api/admin/funding" && method === "GET") return payments.adminListFunding(env, a, url);
  const fundingReview = path.match(/^\/api\/admin\/funding\/([^/]+)\/review$/);
  if (fundingReview && method === "POST") return payments.adminReviewFunding(env, a, me, fundingReview[1], await readJson(request), ip);
  if (path === "/api/admin/withdrawals" && method === "GET") return payments.adminListWithdrawals(env, a, url);
  const wdReview = path.match(/^\/api\/admin\/withdrawals\/([^/]+)\/review$/);
  if (wdReview && method === "POST") return payments.adminReviewWithdrawal(env, a, me, wdReview[1], await readJson(request), ip);
  const wdReveal = path.match(/^\/api\/admin\/withdrawals\/([^/]+)\/reveal$/);
  if (wdReveal && method === "POST") return payments.adminRevealPayout(env, a, me, wdReveal[1], ip);
  throw new HttpError(404, "Endpoint not found.", "NOT_FOUND");
}

function requireSession(user: SessionUser | null): SessionUser {
  if (!user) throw new HttpError(401, "Sign in to continue.", "UNAUTHENTICATED");
  return user;
}

async function requireUserE(env: Env, user: SessionUser | null): Promise<SessionUser> {
  return auth.requireUser(env, user);
}

function requireAdmin(ctx: AdminContext | null): AdminContext {
  if (!ctx) throw new HttpError(403, "Administrator access required.", "FORBIDDEN");
  return ctx;
}

export { requirePermission };
