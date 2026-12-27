import type { Env } from "./env";
import type { SessionUser, AdminContext } from "./db";
import { requirePermission, can } from "./db";
import { HttpError, now, uid, json } from "./lib";
import { paymentsEnabled } from "./payments";

const LIMITS: Record<string, { max: number; visibility: "public" | "private"; mimes: string[] }> = {
  avatar: { max: 2 * 1024 * 1024, visibility: "public", mimes: ["image/png", "image/jpeg", "image/webp"] },
  site_logo: { max: 2 * 1024 * 1024, visibility: "public", mimes: ["image/png", "image/jpeg", "image/webp"] },
  market_image: { max: 4 * 1024 * 1024, visibility: "public", mimes: ["image/png", "image/jpeg", "image/webp"] },
  market_banner: { max: 6 * 1024 * 1024, visibility: "public", mimes: ["image/png", "image/jpeg", "image/webp"] },
  comment_attachment: { max: 3 * 1024 * 1024, visibility: "public", mimes: ["image/png", "image/jpeg", "image/gif", "image/webp"] },
  payment_evidence: { max: 8 * 1024 * 1024, visibility: "private", mimes: ["image/png", "image/jpeg", "application/pdf"] },
};

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf" };

/** Verifies the file's leading bytes match the declared MIME type. */
export function sniffMime(bytes: Uint8Array): string | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "application/pdf";
  return null;
}

export async function uploadMedia(req: Request, env: Env, user: SessionUser, admin: AdminContext | null): Promise<Response> {
  const form = await req.formData().catch(() => null);
  if (!form) throw new HttpError(400, "Upload must be multipart form data.", "VALIDATION");
  const kind = String(form.get("kind") ?? "");
  const rule = LIMITS[kind];
  if (!rule) throw new HttpError(400, "Unknown upload type.", "VALIDATION");
  if (kind === "market_image" || kind === "market_banner") requirePermission(admin, "markets.manage");
  if (kind === "site_logo") requirePermission(admin, "settings.edit");
  if (kind === "payment_evidence" && !paymentsEnabled(env)) throw new HttpError(423, "Payment evidence uploads are not available.", "PAYMENTS_LOCKED");
  const file = form.get("file") as File | null;
  if (!file || typeof file.arrayBuffer !== "function") throw new HttpError(400, "Choose a file to upload.", "VALIDATION");
  if (file.size <= 0 || file.size > rule.max) throw new HttpError(413, `File must be under ${Math.round(rule.max / 1048576)} MB.`, "PAYLOAD_TOO_LARGE");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffMime(bytes);
  if (!sniffed || !rule.mimes.includes(sniffed)) throw new HttpError(415, "Unsupported or mismatched file type.", "UNSUPPORTED_MEDIA");
  const id = uid();
  const key = `${kind}/${id}.${EXT[sniffed]}`;
  await env.R2.put(key, bytes, {
    httpMetadata: { contentType: sniffed, cacheControl: rule.visibility === "public" ? "public, max-age=86400" : "private, no-store" },
  });
  await env.DB.prepare(
    "INSERT INTO media_assets (id, owner_user_id, kind, r2_key, mime, size_bytes, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, user.id, kind, key, sniffed, bytes.length, rule.visibility, now()).run();
  return json({ media: { id, kind, mime: sniffed, url: `/api/media/${id}` } }, 201);
}

export async function serveMedia(env: Env, id: string, user: SessionUser | null, admin: AdminContext | null): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(404, "Not found.", "NOT_FOUND");
  const row = await env.DB.prepare("SELECT r2_key, mime, visibility, owner_user_id, kind FROM media_assets WHERE id = ?").bind(id).first<any>();
  if (!row) throw new HttpError(404, "Not found.", "NOT_FOUND");
  if (row.visibility === "private") {
    const allowed = !!user && (user.id === row.owner_user_id || (admin !== null && can(admin, "payments.review")));
    if (!allowed) throw new HttpError(404, "Not found.", "NOT_FOUND");
  }
  const obj = await env.R2.get(row.r2_key);
  if (!obj) throw new HttpError(404, "Not found.", "NOT_FOUND");
  const headers = new Headers();
  headers.set("content-type", row.mime);
  headers.set("x-content-type-options", "nosniff");
  headers.set("content-security-policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  headers.set("content-disposition", "inline");
  headers.set("cache-control", row.visibility === "public" ? "public, max-age=86400" : "private, no-store");
  return new Response(obj.body, { headers });
}
