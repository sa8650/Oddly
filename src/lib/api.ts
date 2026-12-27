// Thin typed wrapper around the backend API.
// All requests carry the session cookie (same-origin) and return parsed JSON.

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

async function request<T = any>(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    query?: Record<string, string | number | undefined | null>;
  } = {}
): Promise<T> {
  const url = new URL(path, isBrowser() ? window.location.origin : "http://localhost");
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers,
      credentials: "same-origin",
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e: any) {
    throw new ApiError("network_error", e?.message || "Network error — is the API running?", 0);
  }

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = data?.error;
    throw new ApiError(err?.code || "http_error", err?.message || `HTTP ${res.status}`, res.status);
  }
  if (data && data.ok === false) {
    throw new ApiError(data.error?.code || "api_error", data.error?.message || "Request failed", res.status);
  }
  return (data?.data ?? data) as T;
}

export const api = {
  get: <T = any>(path: string, query?: Record<string, string | number | undefined | null>) =>
    request<T>(path, { method: "GET", query }),
  post: <T = any>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
  put: <T = any>(path: string, body?: unknown) => request<T>(path, { method: "PUT", body }),
  delete: <T = any>(path: string) => request<T>(path, { method: "DELETE" }),
};

export interface PageEnvelope<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
