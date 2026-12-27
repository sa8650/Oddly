/**
 * Local verification harness. Not deployed.
 * Serves dist/ and routes /api/* through the production handleApi router,
 * backed by a local SQLite file (node:sqlite) that receives the real migrations,
 * and an in-memory R2 stand-in. Outbound Resend mail is written to .local/outbox.log.
 */
import http from "node:http";
import { readFileSync, existsSync, mkdirSync, appendFileSync, statSync } from "node:fs";
import path from "node:path";
import { createFileD1, createMemoryR2 } from "../worker/__tests__/d1-file";
import { applyMigrations } from "./migrate-local";
import { handleApi } from "../worker/api";
import type { Env } from "../worker/env";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PORT = Number(process.env.PORT ?? 8788);
const LOCAL = path.join(ROOT, ".local");
mkdirSync(LOCAL, { recursive: true });
const OUTBOX = path.join(LOCAL, "outbox.log");

const { db, raw } = createFileD1(path.join(LOCAL, "oddly.db"));
const applied = applyMigrations(raw, path.join(ROOT, "migrations"));
if (applied.length) console.log(`Applied migrations: ${applied.join(", ")}`);

const env = {
  DB: db,
  R2: createMemoryR2(),
  SESSION_SECRET: process.env.SESSION_SECRET ?? "local-harness-session-secret-0123456789",
  PAYMENT_OPERATIONS_ENABLED: "false",
  PAYMENT_ENCRYPTION_KEY: process.env.PAYMENT_ENCRYPTION_KEY ?? "local-harness-encryption-key-0123456789",
  ADMIN_BOOTSTRAP_SECRET: process.env.ADMIN_BOOTSTRAP_SECRET,
} as unknown as Env;

// Intercept only the outbound email provider call; everything else is real network.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === "string" ? input : input.url;
  if (url === "https://api.resend.com/emails") {
    appendFileSync(OUTBOX, JSON.stringify({ at: Date.now(), ...JSON.parse(String(init?.body ?? "{}")) }) + "\n");
    return new Response(JSON.stringify({ id: "local" }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(input, init);
}) as typeof fetch;

const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };

async function toRequest(req: http.IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (v !== undefined) headers.set(k, v);
  }
  const body = chunks.length && req.method !== "GET" && req.method !== "HEAD" ? Buffer.concat(chunks) : undefined;
  return new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers, body });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    if (url.pathname.startsWith("/api/")) {
      // Behind a preview proxy the browser Origin differs from the harness URL;
      // treat the incoming Origin as this harness's own origin (harness only).
      const origin = req.headers.origin;
      if (origin) env.APP_ORIGIN = origin;
      const response = await handleApi(await toRequest(req), env);
      res.statusCode = response.status;
      response.headers.forEach((v, k) => {
        if (k.toLowerCase() !== "set-cookie") res.setHeader(k, v);
      });
      const cookies = response.headers.getSetCookie?.() ?? [];
      if (cookies.length) res.setHeader("set-cookie", cookies);
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    let file = path.join(ROOT, "dist", decodeURIComponent(url.pathname));
    if (!existsSync(file) || statSync(file).isDirectory()) file = path.join(ROOT, "dist", "index.html");
    res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  } catch (e) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: { code: "HARNESS", message: String(e) } }));
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`Oddly local harness on http://0.0.0.0:${PORT}`));
