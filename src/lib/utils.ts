export function fmtCredits(n: number | null | undefined, opts: { signed?: boolean; decimals?: number } = {}): string {
  const d = opts.decimals ?? 0;
  const v = n ?? 0;
  const s = d === 0 ? Math.round(v).toLocaleString("en-US") : v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  if (opts.signed && v > 0) return `+${s}`;
  return s;
}

export function fmtUsd(n: number | null | undefined): string {
  const v = n ?? 0;
  return `${v < 0 ? "-" : ""}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 10000 bps = $1.00 per share */
export function fmtBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "—";
  return `${(bps / 10000).toFixed(4)}`;
}

export function fmtPct(bps: number | null | undefined, decimals = 1): string {
  if (bps === null || bps === undefined) return "—";
  return `${(bps / 100).toFixed(decimals)}%`;
}

export function fmtShares(n: number | null | undefined, decimals = 2): string {
  if (n === null || n === undefined) return "0.00";
  return Number(n).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function fmtTime(epochSeconds: number | null | undefined, opts: { relative?: boolean } = {}): string {
  if (!epochSeconds) return "—";
  const d = new Date(epochSeconds * 1000);
  if (opts.relative) {
    const diffMs = Date.now() - d.getTime();
    const diffSec = Math.round(diffMs / 1000);
    const abs = Math.abs(diffSec);
    const units: [number, string][] = [
      [31536000, "yr"], [2592000, "mo"], [604800, "wk"], [86400, "day"], [3600, "hr"], [60, "min"], [1, "sec"],
    ];
    for (const [s, label] of units) {
      const v = Math.floor(abs / s);
      if (v >= 1) return diffSec >= 0 ? `${v} ${label} ago` : `in ${v} ${label}`;
    }
    return "just now";
  }
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function fmtDate(epochSeconds: number | null | undefined): string {
  if (!epochSeconds) return "—";
  return new Date(epochSeconds * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function shortUserId(id: string | undefined | null): string {
  if (!id) return "—";
  return id.length > 8 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id;
}

export function titleCase(s: string | null | undefined): string {
  if (!s) return "";
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function classNames(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
