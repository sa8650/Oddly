/**
 * Oddly backend — core utilities & Cloudflare bindings types.
 * Framework-agnostic helpers used across all Pages Functions.
 */

// Cloudflare Pages Functions environment bindings.
export interface Env {
  DB: D1Database;
  R2: R2Bucket;
  // Secrets / config (set in dashboard or .dev.vars)
  JWT_SECRET: string;
  JWT_ISSUER?: string;
  TOKEN_TTL_SECONDS?: string;
  OTP_TTL_SECONDS?: string;
  APP_URL?: string;
  ENVIRONMENT?: string;
  SITE_NAME?: string;
  EMAIL_PROVIDER?: string;
  EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  MAILGUN_API_KEY?: string;
  MAILGUN_DOMAIN?: string;
  TRANSFERS_ENABLED?: string;
  SIGNUP_CREDITS_ENABLED?: string;
  DEFAULT_SIGNUP_CREDITS?: string;
  MAX_PROMO_CREDITS?: string;
  MARKET_FEE_BPS?: string;
  MAINTENANCE_MODE?: string;
  ADMIN_BOOTSTRAP_TOKEN?: string;
  [key: string]: unknown;
}

export interface SessionUser {
  user_id: string;
  email: string;
  email_verified: number;
  status: string;
  role?: string; // admin role if admin
}

export interface Ctx {
  env: Env;
  request: Request;
  url: URL;
  user?: SessionUser;
  params: Record<string, string>;
  ip: string;
}

export const now = (): number => Math.floor(Date.now() / 1000);

/** Cryptographically-random UUID v4 (Web Crypto). */
export function uuid(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex: string[] = [];
  for (let i = 0; i < 16; i++) hex.push(bytes[i].toString(16).padStart(2, "0"));
  return (
    hex.slice(0, 4).join("") +
    "-" +
    hex.slice(4, 6).join("") +
    "-" +
    hex.slice(6, 8).join("") +
    "-" +
    hex.slice(8, 10).join("") +
    "-" +
    hex.slice(10, 16).join("")
  );
}

/** Random numeric string of given length (for OTP, etc.). */
export function randomDigits(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) out += String(bytes[i] % 10);
  return out;
}

/** Random base62 id (for transaction ids, etc.). */
export function shortId(prefix = ""): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += chars[bytes[i] % chars.length];
  return prefix ? `${prefix}_${s}` : s;
}

export function clampInt(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function parseIntSafe(v: unknown, fallback: number): number {
  const n = typeof v === "string" ? parseInt(v, 10) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export function boolEnv(v: string | undefined, fallback = false): boolean {
  if (v === undefined) return fallback;
  return v === "true" || v === "1" || v === "yes";
}

export function intEnv(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

// ---- Tiny D1 query helpers ------------------------------------------------

export type Row = Record<string, any>;

export async function getRow(
  db: D1Database,
  sql: string,
  params: unknown[] = []
): Promise<Row | null> {
  const r = await db.prepare(sql).bind(...(params as any[])).first();
  return (r as Row) ?? null;
}

export async function allRows(
  db: D1Database,
  sql: string,
  params: unknown[] = []
): Promise<Row[]> {
  const r = await db.prepare(sql).bind(...(params as any[])).all();
  return (r.results as Row[]) ?? [];
}

export async function run(
  db: D1Database,
  sql: string,
  params: unknown[] = []
): Promise<D1Result> {
  return db.prepare(sql).bind(...(params as any[])).run();
}

export interface PaginateOpts {
  page?: number;
  pageSize?: number;
  max?: number;
}

export function paginate(opts: PaginateOpts) {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = clampInt(opts.pageSize ?? 20, 1, opts.max ?? 50);
  return { page, pageSize, offset: (page - 1) * pageSize, limit: pageSize };
}

/** Standard JSON envelope for paginated lists. */
export function pageEnvelope<T>(items: T[], page: number, pageSize: number, total: number) {
  return {
    items,
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}
