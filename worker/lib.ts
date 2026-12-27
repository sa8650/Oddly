import type { Env } from "./env";

export class HttpError extends Error {
  status: number;
  code: string;
  field?: string;
  constructor(status: number, message: string, code = "ERROR", field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export const now = () => Date.now();
export const uid = () => crypto.randomUUID();

export function randomInt(min: number, max: number): number {
  const range = max - min + 1;
  const limit = 0x100000000 - (0x100000000 % range);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return min + (buf[0] % range);
  }
}

export function randomCode(digits: number): string {
  let out = "";
  for (let i = 0; i < digits; i++) out += randomInt(0, 9).toString();
  return out;
}

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64decode(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomToken(bytes = 32): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return b64url(b);
}

export function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(input: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
}

export async function hmacHex(secret: string, input: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(input)));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export { timingSafeEqual };

const PBKDF2_ITERATIONS = 100000;

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    key,
    256
  );
  return b64url(new Uint8Array(bits));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const digest = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${b64url(salt)}$${digest}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number(parts[1]);
  const digest = await pbkdf2(password, b64decode(parts[2]), iterations);
  return timingSafeEqual(digest, parts[3]);
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    const error: Record<string, string> = { code: err.code, message: err.message };
    if (err.field) error.field = err.field;
    return json({ error }, err.status);
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/CHECK constraint failed: (available_units|reserved_units|new_available|new_reserved)/.test(msg)) {
    return json({ error: { code: "INSUFFICIENT_BALANCE", message: "Insufficient available credits for this request." } }, 409);
  }
  if (/UNIQUE constraint failed|PRIMARY KEY/.test(msg) || /market_versions/.test(msg)) {
    return json({ error: { code: "CONFLICT", message: "This request conflicts with a concurrent change. Please retry." } }, 409);
  }
  if (/no such table|no such column|no such function/i.test(msg) || /D1_BINDING|DB.*not.*bound|R2.*not.*bound/i.test(msg)) {
    console.error("service_unavailable", msg.slice(0, 300));
    return json(
      { error: { code: "SERVICE_UNAVAILABLE", message: "A required service is unavailable. The operator may need to finish deployment setup (database migrations or bindings). Please try again later." } },
      503
    );
  }
  console.error("unhandled", msg.slice(0, 500));
  return json({ error: { code: "INTERNAL", message: "The server could not complete this request. Please try again." } }, 500);
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > 64 * 1024) throw new HttpError(413, "Request body too large.", "PAYLOAD_TOO_LARGE");
  const text = await req.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "Malformed JSON body.", "BAD_JSON");
  }
}

export function asInt(v: unknown, name: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v)) {
    throw new HttpError(400, `${name} must be a whole number.`, "VALIDATION");
  }
  if (v < min || v > max) throw new HttpError(400, `${name} must be between ${min} and ${max}.`, "VALIDATION");
  return v;
}

export function asString(v: unknown, name: string, min: number, max: number, optional = false): string | null {
  if (v === undefined || v === null || v === "") {
    if (optional) return null;
    throw new HttpError(400, `${name} is required.`, "VALIDATION");
  }
  if (typeof v !== "string") throw new HttpError(400, `${name} must be text.`, "VALIDATION");
  const t = v.trim();
  if (t.length < min || t.length > max) {
    throw new HttpError(400, `${name} must be ${min}-${max} characters.`, "VALIDATION");
  }
  return t;
}

export function asEnum<T extends string>(v: unknown, name: string, allowed: readonly T[]): T {
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) {
    throw new HttpError(400, `${name} is invalid.`, "VALIDATION");
  }
  return v as T;
}

export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip") ?? "unknown";
}

export function publicOrigin(env: Env, req: Request): string {
  return env.APP_ORIGIN ?? new URL(req.url).origin;
}

export const CREDIT = 100;
export const toUnits = (credits: number) => credits * CREDIT;
