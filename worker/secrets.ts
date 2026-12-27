import type { Env } from "./env";
import { HttpError, now, b64url, b64decode } from "./lib";

/**
 * Encrypted integration credentials. The data key is derived with HKDF-SHA256 from SESSION_SECRET,
 * one derived key per provider. Each record stores a key version, a random 96-bit IV, and an AES-GCM
 * ciphertext bound to the provider name as additional authenticated data.
 * Plaintext credentials never leave this module except to the single outbound call that needs them.
 */
export const CREDENTIAL_KEY_VERSION = 1;
export type CredentialProvider = "resend";

const HKDF_SALT = new TextEncoder().encode("oddly.integration-credentials.salt.v1");

async function credentialKey(env: Env, provider: CredentialProvider): Promise<CryptoKey> {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new HttpError(503, "Server encryption is not configured.", "MISCONFIGURED");
  }
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: HKDF_SALT, info: new TextEncoder().encode(`${provider}:v${CREDENTIAL_KEY_VERSION}`) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptCredential(env: Env, provider: CredentialProvider, plaintext: string) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const aad = new TextEncoder().encode(`${provider}:v${CREDENTIAL_KEY_VERSION}`);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, await credentialKey(env, provider), new TextEncoder().encode(plaintext));
  return { keyVersion: CREDENTIAL_KEY_VERSION, ciphertext: b64url(new Uint8Array(ct)), iv: b64url(iv) };
}

export async function decryptCredential(env: Env, provider: CredentialProvider, row: { key_version: number; ciphertext: string; iv: string }): Promise<string> {
  if (row.key_version !== CREDENTIAL_KEY_VERSION) {
    throw new HttpError(503, "Stored credential uses an unsupported key version.", "CREDENTIAL_UNREADABLE");
  }
  const aad = new TextEncoder().encode(`${provider}:v${row.key_version}`);
  try {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64decode(row.iv) as BufferSource, additionalData: aad },
      await credentialKey(env, provider),
      b64decode(row.ciphertext) as BufferSource
    );
    return new TextDecoder().decode(pt);
  } catch {
    throw new HttpError(503, "Stored credential cannot be read. An administrator must save it again.", "CREDENTIAL_UNREADABLE");
  }
}

export async function credentialRow(db: D1Database, provider: CredentialProvider) {
  return db
    .prepare("SELECT key_version, ciphertext, iv, updated_at FROM integration_credentials WHERE provider = ?")
    .bind(provider)
    .first<{ key_version: number; ciphertext: string; iv: string; updated_at: number }>();
}

export async function saveCredentialStmt(env: Env, db: D1Database, provider: CredentialProvider, plaintext: string, actorId: string, at = now()): Promise<D1PreparedStatement> {
  const enc = await encryptCredential(env, provider, plaintext);
  return db
    .prepare(
      `INSERT INTO integration_credentials (provider, key_version, ciphertext, iv, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(provider) DO UPDATE SET key_version = excluded.key_version, ciphertext = excluded.ciphertext,
         iv = excluded.iv, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
    .bind(provider, enc.keyVersion, enc.ciphertext, enc.iv, actorId, at, at);
}

export function deleteCredentialStmt(db: D1Database, provider: CredentialProvider): D1PreparedStatement {
  return db.prepare("DELETE FROM integration_credentials WHERE provider = ?").bind(provider);
}

export function setPlatformValueStmt(db: D1Database, key: string, value: string, valueType: "bool" | "int" | "string", actorId: string | null, at = now()): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO platform_settings (key, value, value_type, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, value_type = excluded.value_type, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
    .bind(key, value, valueType, actorId, at);
}

/** Constant-time equality for secrets: compares fixed-length SHA-256 digests so length is not leaked. */
export async function secretsMatch(provided: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(provided)), crypto.subtle.digest("SHA-256", enc.encode(expected))]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0 && provided.length > 0;
}
