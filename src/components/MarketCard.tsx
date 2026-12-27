import { Link } from "react-router-dom";
import { Badge } from "./ui";
import type { MarketSlim } from "../lib/types";
import { fmtCredits, fmtPct, fmtTime, classNames } from "../lib/utils";
import { TrendingUp, MessageSquare, Users, Clock } from "lucide-react";

export function statusBadge(status: string) {
  const map: Record<string, { tone: any; label: string }> = {
    open: { tone: "success", label: "Open" },
    paused: { tone: "warning", label: "Paused" },
    draft: { tone: "neutral", label: "Draft" },
    pending_approval: { tone: "warning", label: "Pending" },
    rejected: { tone: "danger", label: "Rejected" },
    closed: { tone: "neutral", label: "Closed" },
    pending_resolution: { tone: "warning", label: "Resolving" },
    disputed: { tone: "danger", label: "Disputed" },
    resolved: { tone: "brand", label: "Resolved" },
    cancelled: { tone: "danger", label: "Cancelled" },
  };
  return map[status] ?? { tone: "neutral", label: status };
}

export function MarketCard({ market }: { market: MarketSlim }) {
  const s = statusBadge(market.status);
  const yesPct = market.yesPct ?? market.yesPriceBps / 100;
  const noPct = market.noPct ?? market.noPriceBps / 100;
  const change = market.change24hBps ?? 0;
  const changePct = (change / 100).toFixed(1);

  return (
    <Link
      to={`/markets/${market.id}`}
      className="group flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 transition-all hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-xl hover:shadow-black/40"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
              style={{ backgroundColor: `${market.category?.color ?? "#64748b"}22`, color: market.category?.color ?? "#94a3b8" }}
            >
              {market.category?.name ?? market.category?.slug ?? "—"}
            </span>
            <Badge tone={s.tone as any}>{s.label}</Badge>
          </div>
          <h3 className="mt-2 line-clamp-2 text-[15px] font-bold leading-snug group-hover:text-violet-300">{market.question}</h3>
        </div>
      </div>

      {market.shortDescription && (
        <p className="line-clamp-2 text-xs text-muted-foreground">{market.shortDescription}</p>
      )}

      {/* Probability bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-yes" />YES · {fmtPct(yesPct * 100)}</span>
          <span className="flex items-center gap-1">NO · {fmtPct(noPct * 100)}<span className="h-2 w-2 rounded-full bg-no" /></span>
        </div>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-muted">
          <div className="bg-yes transition-all" style={{ width: `${Math.max(2, Math.min(98, yesPct))}%` }} />
          <div className="bg-no transition-all" style={{ width: `${Math.max(2, Math.min(98, noPct))}%` }} />
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-border pt-3 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1 font-mono-nums"><TrendingUp size={12} className={classNames(change >= 0 ? "text-emerald-400" : "text-rose-400")} />{change >= 0 ? "+" : ""}{changePct}%</span>
        <span className="font-mono-nums">{fmtCredits(market.volumeTotal)} vol</span>
        <span className="flex items-center gap-1"><Users size={12} />{market.participants}</span>
        <span className="flex items-center gap-1"><MessageSquare size={12} />{market.comments}</span>
      </div>

      {market.closesAt && (
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Clock size={11} />
          <span>{market.closesAt > Date.now() / 1000 ? `Closes ${fmtTime(market.closesAt, { relative: true })}` : "Closed"}</span>
        </div>
      )}
    </Link>
  );
}
