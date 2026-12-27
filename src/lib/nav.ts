/** Only same-origin absolute paths. Rejects //host, /\host, schemes, and control characters. */
export function safeNext(raw: string | null): string {
  if (!raw || raw.length > 300) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return "/";
  return raw;
}
