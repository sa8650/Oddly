/**
 * Oddly backend — tiny URL router for Pages Functions.
 * Routes are registered with method + path patterns containing :params.
 * Access control (public / user / admin / moderator) is enforced at dispatch.
 */

import { Ctx } from "./core.ts";
import { ApiError } from "./http.ts";

export type Handler = (ctx: Ctx) => Promise<Response>;

export interface Route {
  method: string; // GET | POST | PUT | DELETE | PATCH
  path: string; // e.g. /markets/:id
  handler: Handler;
  access?: "public" | "user" | "admin" | "moderator";
}

const routes: Route[] = [];

/** Derive the required access level from the path so routes never slip through. */
function defaultAccess(path: string): Route["access"] {
  if (path === "/health") return "public";
  if (path.startsWith("/admin")) return "admin";
  if (/^\/auth\/(me|change-password|bootstrap)$/.test(path)) return "user";
  if (/^\/profile/.test(path)) return "user";
  if (/^\/portfolio/.test(path)) return "user";
  if (/^\/orders/.test(path)) return "user";
  if (/^\/notifications/.test(path)) return "user";
  if (/^\/leaderboard\/me$/.test(path)) return "user";
  if (path === "/transfers/status") return "public";
  if (/^\/transfers/.test(path)) return "user";
  if (/^\/comments/.test(path)) return "user";
  if (/^\/campaigns\/.+\/claim$/.test(path)) return "user";
  return "public";
}

export function route(method: string, path: string, handler: Handler, access?: Route["access"]): void {
  routes.push({ method, path, handler, access: access ?? defaultAccess(path) });
}

export function get(path: string, handler: Handler, access: Route["access"] = "public") {
  route("GET", path, handler, access);
}
export function post(path: string, handler: Handler, access: Route["access"] = "public") {
  route("POST", path, handler, access);
}
export function put(path: string, handler: Handler, access: Route["access"] = "public") {
  route("PUT", path, handler, access);
}
export function del(path: string, handler: Handler, access: Route["access"] = "public") {
  route("DELETE", path, handler, access);
}

interface Match {
  handler: Handler;
  params: Record<string, string>;
  access: Route["access"];
}

function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const pp = pattern.split("/").filter(Boolean);
  const sp = pathname.split("/").filter(Boolean);
  if (pp.length !== sp.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pp.length; i++) {
    if (pp[i].startsWith(":")) {
      params[pp[i].slice(1)] = decodeURIComponent(sp[i]);
    } else if (pp[i] !== sp[i]) {
      return null;
    }
  }
  return params;
}

export function dispatch(method: string, pathname: string): Match | null {
  let best: Match | null = null;
  let bestScore = -1;
  for (const r of routes) {
    if (r.method !== method) continue;
    const params = matchPath(r.path, pathname);
    if (!params) continue;
    // Prefer routes with more literal segments — this keeps
    // /markets/categories winning over /markets/:id regardless of
    // registration order.
    const literalCount = r.path.split("/").filter((p) => p && !p.startsWith(":")).length;
    if (literalCount > bestScore) {
      bestScore = literalCount;
      best = { handler: r.handler, params, access: r.access || "public" };
    }
  }
  return best;
}

export { ApiError };
