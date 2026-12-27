import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { Campaign } from "../lib/types";
import { Button, Card, Badge, Spinner, EmptyState, PageHeader, Input } from "../components/ui";
import { classNames, fmtCredits, fmtTime } from "../lib/utils";
import { Gift, Clock, CheckCircle2, AlertTriangle } from "lucide-react";

export function CampaignsPage() {
  const { user, refresh } = useAuth();
  const [items, setItems] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = () => {
    setLoading(true);
    api.get<{ items: Campaign[] }>("/api/campaigns").then((d) => setItems(d.items || [])).catch(() => setItems([])).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const claim = async (c: Campaign) => {
    setClaiming(c.id); setMsg(null);
    try {
      const res = await api.post<{ credited: number; campaign: string }>(`/api/campaigns/${c.id}/claim`, { code: code || undefined });
      setMsg({ tone: "ok", text: `Claimed ${fmtCredits(res.credited)} credits — ${res.campaign}.` });
      setCode("");
      load();
      await refresh();
    } catch (e: any) {
      setMsg({ tone: "err", text: e?.message || "Could not claim campaign" });
    } finally { setClaiming(null); }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Promotional campaigns" subtitle="Free virtual credits — no real value, no payouts." />

      {msg && (
        <div className={classNames("rounded-xl p-3 text-sm font-semibold", msg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300")}>{msg.text}</div>
      )}

      {!user && (
        <Card className="p-4 text-center text-sm text-muted-foreground">
          <Gift size={18} className="mx-auto mb-2 text-muted-foreground" />
          Log in to claim free virtual credits.
        </Card>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><Spinner /></div>
      ) : items.length === 0 ? (
        <EmptyState icon={<Gift size={24} />} title="No active campaigns" description="Check back soon — campaigns appear here when they're live." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((c) => {
            const ends = c.endsAt && c.endsAt < Date.now() / 1000;
            const startsInFuture = c.startsAt && c.startsAt > Date.now() / 1000;
            const progress = c.totalBudget ? Math.min(100, Math.round((c.distributed / c.totalBudget) * 100)) : 0;
            return (
              <Card key={c.id} className="flex flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/30 to-orange-500/30 text-amber-300">
                    <Gift size={20} />
                  </div>
                  <Badge tone={startsInFuture ? "neutral" : ends ? "danger" : "success"}>{startsInFuture ? "Upcoming" : ends ? "Ended" : "Active"}</Badge>
                </div>
                <h2 className="mt-3 text-base font-bold leading-tight">{c.name}</h2>
                {c.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{c.description}</p>}
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-mono-nums text-3xl font-extrabold text-amber-300">{fmtCredits(c.credits)}</span>
                  <span className="text-xs text-muted-foreground">credits per claim</span>
                </div>

                {c.totalBudget && (
                  <div className="mt-3">
                    <div className="flex justify-between text-[11px] text-muted-foreground"><span>Distributed</span><span>{fmtCredits(c.distributed)} / {fmtCredits(c.totalBudget)}</span></div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
                      <div className="h-full bg-amber-400 transition-all" style={{ width: `${progress}%` }} />
                    </div>
                  </div>
                )}

                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Clock size={12} />
                  {c.endsAt ? `Ends ${fmtTime(c.endsAt, { relative: true })}` : "Until end of time"}
                  {c.maxPerUser && <span>· {c.maxPerUser} claim{c.maxPerUser === 1 ? "" : "s"} per user</span>}
                </div>

                {c.code && (
                  <div className="mt-3">
                    <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Campaign code" className="h-9 text-xs" />
                  </div>
                )}

                {c.claimed ? (
                  <div className="mt-3 flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 size={14} /> Claimed
                  </div>
                ) : (
                  <Button className="mt-3 w-full" onClick={() => claim(c)} disabled={claiming === c.id || !user || startsInFuture || !!ends}>
                    {claiming === c.id ? <Spinner /> : <><Gift size={14} /> Claim credits</>}
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
