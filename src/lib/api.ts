export class ApiError extends Error {
  status: number;
  code: string;
  field?: string;
  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

const STATUS_MESSAGES: Record<number, string> = {
  404: "That page or item could not be found.",
  500: "The server ran into a problem completing this request. Please try again in a moment.",
  502: "The server is temporarily unavailable. Please try again in a moment.",
  503: "A service Oddly depends on is unavailable right now. Please try again later.",
};

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = opts.method ?? (opts.body === undefined ? "GET" : "POST");
  const headers: Record<string, string> = { "x-oddly-request": "1", accept: "application/json" };
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) {
    body = opts.body;
  } else if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "NETWORK", "Could not reach the server. Check your connection and try again.");
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = data?.error;
    if (err && typeof err.message === "string") {
      throw new ApiError(res.status, typeof err.code === "string" ? err.code : "HTTP", err.message, typeof err.field === "string" ? err.field : undefined);
    }
    throw new ApiError(res.status, "HTTP", STATUS_MESSAGES[res.status] ?? `Request failed. Please try again (status ${res.status}).`);
  }
  return data as T;
}

export function newKey(): string {
  return crypto.randomUUID();
}
