export function credits(units: number | null | undefined, digits = 2): string {
  if (units === null || units === undefined) return "—";
  return (units / 100).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function signedCredits(units: number): string {
  const v = credits(Math.abs(units));
  return units > 0 ? `+${v}` : units < 0 ? `-${v}` : v;
}

export function cents(price: number | null | undefined): string {
  if (price === null || price === undefined) return "—";
  return `${price}¢`;
}

export function pct(price: number | null | undefined): string {
  if (price === null || price === undefined) return "—";
  return `${price}%`;
}

export function shares(n: number): string {
  return n.toLocaleString("en-US");
}

export function volume(credits: number): string {
  if (credits >= 1_000_000) return `${(credits / 1_000_000).toFixed(1)}M`;
  if (credits >= 1_000) return `${(credits / 1_000).toFixed(1)}K`;
  return credits.toFixed(0);
}

export function dateTime(ms: number | null | undefined): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function shortDate(ms: number | null | undefined): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function timeAgo(ms: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return shortDate(ms);
}

export function closesIn(ms: number): string {
  const d = ms - Date.now();
  if (d <= 0) return "Closed";
  const days = Math.floor(d / 86400000);
  if (days >= 1) return `${days}d left`;
  const hours = Math.floor(d / 3600000);
  if (hours >= 1) return `${hours}h left`;
  return `${Math.max(1, Math.floor(d / 60000))}m left`;
}

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Pending approval",
  OPEN: "Open",
  PAUSED: "Paused",
  CLOSED: "Closed",
  PENDING_RESOLUTION: "Pending resolution",
  RESOLVED: "Resolved",
  CANCELLED: "Cancelled",
  DISPUTED: "Disputed",
  OPEN_ORDER: "Open",
  PARTIAL: "Partially filled",
  FILLED: "Filled",
  EXPIRED: "Expired",
};
