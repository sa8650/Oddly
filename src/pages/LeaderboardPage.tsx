import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PageEnvelope } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Card, Spinner, Tabs, Badge } from "../components/ui";
import { classNames, fmtCredits } from "../lib/utils";
import { Trophy, Medal, Crown, Activity } from "lucide-react";

type Tab = "pnl" | "active" | "accuracy";
type Period = "all" | "1M";

export function LeaderboardPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("pnl");
  const [period, setPeriod] = useState<Period>("all");
  const [envelope, setEnvelope] = useState<PageEnvelope<any> | null>(null);
  const [myRank, setMyRank] = useState<{ rank: number; realized_credits: number; markets: number } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.get<any>("/api/leaderboard", { tab, period, page: 1, pageSize: 25 }).then((d) => setEnvelope(d)).catch(() => setEnvelope(null)).finally(() => setLoading(false));
  }, [tab, period]);

  useEffect(() => {
    if (!user) return;
    api.get<any>("/api/leaderboard/me").then(setMyRank).catch(() => {});
  }, [user]);

  const valueLabel = tab === "accuracy" ? "Win rate" : tab === "active" ? "Markets participated" : "Realized credits";
  const formatValue = (v: number) => tab === "accuracy" ? `${v?.toFixed(1) ?? "0.0"}%` : fmtCredits(v);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Leaderboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">Top traders by {valueLabel.toLowerCase()}.</p>
        </div>
        {myRank && (
          <Card className="flex items-center gap-4 px-5 py-3">
            <Trophy size={22} className="text-amber-400" />
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Your rank</div>
              <div className="text-lg font-bold">#{myRank.rank} <span className="text-sm font-semibold text-muted-foreground">· {fmtCredits(myRank.realized_credits)} realized</span></div>
            </div>
          </Card>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          tabs={[
            { id: "pnl", label: <span className="flex items-center gap-1.5"><Medal size={15} /> P&amp;L</span> },
            { id: "active", label: <span className="flex items-center gap-1.5"><Activity size={15} /> Active</span> },
            { id: "accuracy", label: <span className="flex items-center gap-1.5"><Trophy size={15} /> Accuracy</span> },
          ]}
          value={tab}
          onChange={setTab}
        />
        <Tabs
          tabs={[
            { id: "all", label: "All time" },
            { id: "1M", label: "Last 30 days" },
          ]}
          value={period}
          onChange={setPeriod}
        />
      </div>

      {loading ? (
        <div className="flex justify-center py-24"><Spinner /></div>
      ) : !envelope || envelope.items.length === 0 ? (
        <Card className="p-10 text-center">
          <Trophy size={28} className="mx-auto text-muted-foreground" />
          <h3 className="mt-3 text-base font-bold">No rankings yet</h3>
          <p className="mt-1 text-sm text-muted-foreground">The leaderboard fills up as markets resolve. Resolve a market and you'll show up here.</p>
        </Card>
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {envelope.items.map((row, i) => {
            const isMe = user && row.user_id === user.user_id;
            return (
              <div key={row.user_id} className={classNames("flex items-center gap-4 p-4 transition-colors", isMe && "bg-violet-500/10", i < 3 && "bg-amber-500/5")}>
                <div className="flex w-10 shrink-0 flex-col items-center justify-center">
                  {i === 0 ? <Crown size={22} className="text-amber-400" /> : i === 1 ? <Medal size={20} className="text-slate-300" /> : i === 2 ? <Medal size={20} className="text-amber-700" /> : <span className="font-mono-nums text-sm font-bold text-muted-foreground">#{row.rank}</span>}
                </div>
                <Link to={`/users/${row.user_id}`} className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-violet-500/20 text-sm font-bold text-violet-300">
                    {(row.display_name || row.username)?.[0]?.toUpperCase() ?? "U"}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold">{row.display_name || row.username} {isMe && <Badge tone="brand" className="ml-1">You</Badge>}</div>
                    <div className="truncate text-[11px] text-muted-foreground">@{row.username}</div>
                  </div>
                </Link>
                <div className="text-right">
                  <div className="font-mono-nums text-lg font-bold text-emerald-400">{formatValue(row.value)}</div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{row.markets} market{row.markets === 1 ? "" : "s"}</div>
                </div>
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
