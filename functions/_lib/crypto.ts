/**
 * Oddly backend — cryptography: password hashing (PBKDF2-HMAC-SHA256),
 * OTP hashing, and HMAC-SHA256 JWT session tokens. All using Web Crypto.
 */

import { Env } from "./core.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---- Password hashing ------------------------------------------------------

const PBKDF2_ITERATIONS = 120_000;

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = toBase64Url(saltBytes);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    keyMaterial,
    256
  );
  const hash = toBase64Url(new Uint8Array(bits));
  return { hash, salt };
}

export async function verifyPassword(
  password: string,
  hash: string,
  salt: string
): Promise<boolean> {
  try {
    const saltBytes = fromBase64Url(salt);
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      enc.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
      keyMaterial,
      256
    );
    const computed = toBase64Url(new Uint8Array(bits));
    return timingSafeEqual(computed, hash);
  } catch {
    return false;
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---- OTP -------------------------------------------------------------------

export function generateOtp(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) out += String(bytes[i] % 10);
  return out;
}

export async function hashOtp(otp: string): Promise<string> {
  const data = enc.encode("otp:" + otp);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return toBase64Url(new Uint8Array(digest));
}

// ---- JWT (HMAC-SHA256) -----------------------------------------------------

export interface JwtPayload {
  sub: string; // user_id
  jti: string; // session id
  iat: number;
  exp: number;
  [k: string]: unknown;
}

function base64UrlJson(obj: unknown): string {
  return toBase64Url(enc.encode(JSON.stringify(obj)));
}

async function getHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signToken(
  payload: Omit<JwtPayload, "iat" | "exp">,
  secret: string,
  ttlSeconds: number,
  issuer: string
): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const header = { alg: "HS256", typ: "JWT" };
  const body = { ...payload, iat, exp, iss: issuer };
  const data = base64UrlJson(header) + "." + base64UrlJson(body);
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return data + "." + toBase64Url(new Uint8Array(sig));
}

export async function verifyToken(
  token: string,
  secret: string,
  issuer: string
): Promise<JwtPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const data = parts[0] + "." + parts[1];
    const sig = fromBase64Url(parts[2]);
    const key = await getHmacKey(secret);
    const ok = await crypto.subtle.verify("HMAC", key, sig, enc.encode(data));
    if (!ok) return null;
    const body = JSON.parse(dec.decode(fromBase64Url(parts[1]))) as JwtPayload;
    if (body.iss !== issuer) return null;
    if (body.exp * 1000 < Date.now()) return null;
    return body;
  } catch {
    return null;
  }
}

// ---- Generic hashing -------------------------------------------------------

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function envSecret(env: Env): string {
  return env.JWT_SECRET || "insecure-development-secret-change-me";
}
