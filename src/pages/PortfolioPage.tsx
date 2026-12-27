import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PageEnvelope } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { PortfolioOverview } from "../lib/types";
import { Button, Card, EmptyState, Spinner, StatCard, Tabs, Badge } from "../components/ui";
import { classNames, fmtCredits, fmtShares, fmtTime, titleCase } from "../lib/utils";
import { Wallet, TrendingUp, TrendingDown, Activity, ArrowRight, History } from "lucide-react";

type Tab = "overview" | "positions" | "orders" | "transactions" | "transfers";

export function PortfolioPage() {
  const { user, refresh: refreshMe } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  const [overview, setOverview] = useState<PortfolioOverview | null>(null);
  const [positions, setPositions] = useState<any[]>([]);
  const [orders, setOrders] = useState<PageEnvelope<any> | null>(null);
  const [transactions, setTransactions] = useState<PageEnvelope<any> | null>(null);
  const [transfers, setTransfers] = useState<{ items: any[]; total: number } | null>(null);
  const [transferStatus, setTransferStatus] = useState<{ enabled: boolean; maxAmount: number; feeBps: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [o, p, tr, t, ts] = await Promise.all([
        api.get<PortfolioOverview>("/api/portfolio/overview"),
        api.get<{ items: any[] }>("/api/portfolio/positions"),
        api.get<PageEnvelope<any>>("/api/portfolio/orders", { page: 1, pageSize: 20 }),
        api.get<PageEnvelope<any>>("/api/portfolio/transactions", { page: 1, pageSize: 20 }),
        api.get<{ enabled: boolean; maxAmount: number; feeBps: number }>("/api/transfers/status"),
      ]);
      setOverview(o);
      setPositions(p.items || []);
      setOrders(tr);
      setTransactions(t);
      setTransferStatus(ts);
    } catch (e: any) {
      setError(e?.message || "Failed to load portfolio");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [user]);

  if (loading) return <div className="flex justify-center py-24"><Spinner /></div>;
  if (error) return <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">{error}</div>;
  if (!overview) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Portfolio</h1>
          <p className="mt-1 text-sm text-muted-foreground">Your virtual credits and positions. No real money, ever.</p>
        </div>
        <Tabs
          tabs={[
            { id: "overview", label: "Overview" },
            { id: "positions", label: "Positions" },
            { id: "orders", label: "Orders" },
            { id: "transactions", label: "Transactions" },
            { id: "transfers", label: "Transfers" },
          ]}
          value={tab}
          onChange={(v) => setTab(v as Tab)}
        />
      </div>

      {tab !== "transfers" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Available" value={<span className="text-emerald-400">{fmtCredits(overview.available)}</span>} icon={<Wallet size={18} />} sub="spendable balance" />
          <StatCard label="Portfolio value" value={fmtCredits(overview.portfolioValue)} icon={<TrendingUp size={18} />} sub={`${overview.openPositions} open position${overview.openPositions === 1 ? "" : "s"}`} />
          <StatCard label="Open orders" value={<span className="text-violet-300">{overview.openOrders}</span>} icon={<History size={18} />} sub={`${fmtCredits(overview.openOrderRemaining, { decimals: 2 })} remaining`} />
          <StatCard label="Unrealized PnL" value={<span className={classNames(overview.unrealizedPnl >= 0 ? "text-emerald-400" : "text-rose-400")}>{overview.unrealizedPnl >= 0 ? "+" : ""}{fmtCredits(overview.unrealizedPnl)}</span>} icon={<Activity size={18} />} sub={`Realized: +${fmtCredits(overview.realizedPnl)}`} />
        </div>
      )}

      {tab === "overview" && <OverviewTab overview={overview} />}

      {tab === "positions" && <PositionsTab positions={positions} />}

      {tab === "orders" && <OrdersTab envelope={orders} />}

      {tab === "transactions" && <TransactionsTab envelope={transactions} />}

      {tab === "transfers" && <TransfersTab status={transferStatus} onRefresh={load} />}
    </div>
  );
}

function OverviewTab({ overview }: { overview: PortfolioOverview }) {
  return (
    <Card className="p-6">
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Balance breakdown</h2>
          <div className="mt-3 space-y-2 text-sm">
            <Row label="Lifetime volume" value={fmtCredits(overview.lifetimeVolume)} />
            <Row label="Total earned" value={<span className="text-emerald-400">+{fmtCredits(overview.totalEarned)}</span>} />
            <Row label="Total spent" value={<span className="text-rose-400">-{fmtCredits(overview.totalSpent)}</span>} />
            <Row label="Resolved value" value={fmtCredits(overview.resolvedValue)} />
            <Row label="Open position value" value={fmtCredits(overview.positionsValue)} />
          </div>
        </div>
        <div className="rounded-xl border border-dashed border-border bg-bg-subtle p-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Notes</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-muted-foreground">
            <li>Virtual credits only — nothing here can be cashed out.</li>
            <li>Positions are auto-valued at the latest pool price.</li>
            <li>Realized P&amp;L accrues from SELL orders and from market resolutions.</li>
            <li>Transfers are disabled by default pending legal approval — see the Transfers tab.</li>
          </ul>
        </div>
      </div>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: any }) {
  return (
    <div className="flex items-center justify-between border-b border-border/60 pb-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono-nums font-semibold">{value}</span>
    </div>
  );
}

function PositionsTab({ positions }: { positions: any[] }) {
  if (positions.length === 0) return <EmptyState icon={<Wallet size={24} />} title="No positions yet" description="Buy shares from a market and they'll show up here." />;
  return (
    <Card className="divide-y divide-border">
      {positions.map((p) => (
        <Link key={p.id} to={`/markets/${p.marketId}`} className="flex flex-wrap items-center gap-3 p-4 transition-colors hover:bg-muted/30">
          <Badge tone={p.side === "YES" ? "yes" : "no"}>{p.side}</Badge>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold">{p.question}</div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
              <span>{fmtShares(p.shares)} shares</span>
              <span>avg {(p.avgPriceBps / 10000).toFixed(3)}</span>
              <span>status: {p.status}</span>
            </div>
          </div>
          <div className="text-right">
            <div className="font-mono-nums text-sm font-bold">{fmtCredits(p.value)}</div>
            <div className={classNames("text-[11px] font-semibold", (p.unrealizedPnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400")}>
              {(p.unrealizedPnl ?? 0) >= 0 ? "+" : ""}{fmtCredits(p.unrealizedPnl)} PnL
            </div>
          </div>
        </Link>
      ))}
    </Card>
  );
}

function OrdersTab({ envelope }: { envelope: PageEnvelope<any> | null }) {
  if (!envelope || envelope.items.length === 0) return <EmptyState icon={<History size={24} />} title="No orders yet" description="Your orders — filled, resting, or cancelled — appear here." />;
  return (
    <Card className="divide-y divide-border">
      {envelope.items.map((o) => (
        <div key={o.id} className="flex flex-wrap items-center gap-3 p-4">
          <Badge tone={o.action === "BUY" ? "yes" : "no"}>{o.action} {o.side}</Badge>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{o.marketQuestion}</div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {o.type} · {fmtShares(o.filledQuantity)} / {fmtShares(o.quantity)} @ {o.avgFillPriceBps ? (o.avgFillPriceBps / 10000).toFixed(3) : "—"} · {fmtTime(o.updatedAt, { relative: true })}
            </div>
          </div>
          <Badge tone={o.status === "filled" ? "success" : o.status === "cancelled" || o.status === "expired" ? "neutral" : "warning"}>{o.status}</Badge>
        </div>
      ))}
    </Card>
  );
}

function TransactionsTab({ envelope }: { envelope: PageEnvelope<any> | null }) {
  if (!envelope || envelope.items.length === 0) return <EmptyState icon={<History size={24} />} title="No transactions" description="Every credit movement lands here." />;
  return (
    <Card className="divide-y divide-border">
      {envelope.items.map((t) => (
        <div key={t.txn_id ? `${t.txn_id}-${t.id}` : t.id} className="flex items-center gap-3 p-4">
          <div className={classNames("flex h-10 w-10 items-center justify-center rounded-xl", (t.amount ?? 0) >= 0 ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400")}>
            {(t.amount ?? 0) >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{titleCase(t.type)}</div>
            <div className="truncate text-[11px] text-muted-foreground">{t.description || "—"} · {fmtTime(t.created_at, { relative: true })}</div>
          </div>
          <div className={classNames("text-right font-mono-nums", (t.amount ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400")}>
            <div className="text-sm font-bold">{(t.amount ?? 0) >= 0 ? "+" : ""}{fmtCredits(t.amount)}</div>
            {t.new_balance !== undefined && <div className="text-[10px] text-muted-foreground">balance {fmtCredits(t.new_balance)}</div>}
          </div>
        </div>
      ))}
    </Card>
  );
}

function TransfersTab({ status, onRefresh }: { status: { enabled: boolean; maxAmount: number; feeBps: number } | null; onRefresh: () => void }) {
  const { user } = useAuth();
  const [enabled, setEnabled] = useState(status?.enabled ?? false);
  const [maxAmount, setMaxAmount] = useState(status?.maxAmount ?? 0);
  const [feeBps, setFeeBps] = useState(status?.feeBps ?? 0);
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [history, setHistory] = useState<{ items: any[]; total: number } | null>(null);

  useEffect(() => {
    if (status) {
      setEnabled(status.enabled);
      setMaxAmount(status.maxAmount);
      setFeeBps(status.feeBps);
    }
  }, [status]);

  useEffect(() => {
    if (!enabled) return;
    api.get<{ items: any[]; total: number }>("/api/transfers").then(setHistory).catch(() => {});
  }, [enabled, status]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true); setMsg(null);
    try {
      const target = await api.get<{ user_id: string; username: string }>(`/api/users/username/${encodeURIComponent(recipient.trim())}`);
      if (target.user_id === user.user_id) {
        setMsg({ tone: "err", text: "You cannot transfer to yourself." });
        setBusy(false);
        return;
      }
      await api.post("/api/transfers", { toUserId: target.user_id, amount: Number(amount), note: note.trim() || undefined });
      setMsg({ tone: "ok", text: "Transfer sent." });
      setAmount(""); setNote("");
      const h = await api.get<{ items: any[]; total: number }>("/api/transfers");
      setHistory(h);
      onRefresh();
    } catch (e: any) {
      setMsg({ tone: "err", text: e?.message || "Transfer failed" });
    } finally { setBusy(false); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Send credits</h2>
          <Badge tone={enabled ? "success" : "neutral"}>{enabled ? "Enabled" : "Disabled"}</Badge>
        </div>
        {!enabled ? (
          <div className="mt-4 rounded-xl border border-dashed border-border bg-muted/40 p-5 text-center">
            <div className="text-sm font-bold text-foreground">User-to-user transfers are disabled</div>
            <p className="mx-auto mt-2 max-w-sm text-xs text-muted-foreground">
              Transfers are intentionally disabled pending legal approval. This is a deliberate safety default, not a bug.
              Enabled by an administrator via the settings panel only.
            </p>
          </div>
        ) : (
          <form onSubmit={send} className="mt-4 space-y-3">
            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Recipient username</label>
              <input value={recipient} onChange={(e) => setRecipient(e.target.value)} required placeholder="username" className="mt-1.5 h-11 w-full rounded-xl border border-border bg-bg-inset px-3.5 text-sm" />
            </div>
            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Amount (credits)</label>
              <input type="number" min="1" max={maxAmount} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="100" className="mt-1.5 h-11 w-full rounded-xl border border-border bg-bg-inset px-3.5 font-mono-nums text-sm" />
              <div className="mt-1 text-[11px] text-muted-foreground">Max per transfer: {fmtCredits(maxAmount)}{feeBps ? ` · Fee: ${feeBps / 100}%` : " · No fee"}</div>
            </div>
            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Note (optional)</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={280} placeholder="What's this for?" className="mt-1.5 h-11 w-full rounded-xl border border-border bg-bg-inset px-3.5 text-sm" />
            </div>
            {msg && <div className={classNames("rounded-lg p-2.5 text-xs font-semibold", msg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300")}>{msg.text}</div>}
            <Button type="submit" size="lg" className="w-full" disabled={busy || !amount || Number(amount) <= 0}>
              {busy ? <Spinner /> : "Send"}
            </Button>
          </form>
        )}
      </Card>

      <Card className="p-6">
        <h2 className="text-base font-bold">Transfer history</h2>
        {!enabled ? (
          <p className="mt-4 text-sm text-muted-foreground">No transfer history available — transfers are disabled.</p>
        ) : !history ? (
          <div className="mt-4 flex justify-center py-10"><Spinner /></div>
        ) : history.items.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">No transfers yet.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {history.items.slice(0, 20).map((t) => {
              const mine = t.from_user_id === user?.user_id;
              const other = mine ? t.to_username : t.from_username;
              return (
                <div key={t.id} className="flex items-center justify-between rounded-xl border border-border bg-bg-subtle p-3">
                  <div>
                    <div className="text-sm font-semibold">{mine ? "Sent to" : "Received from"} <span className="text-violet-300">@{other || (mine ? "recipient" : "sender")}</span></div>
                    <div className="text-[11px] text-muted-foreground">{fmtTime(t.created_at, { relative: true })}</div>
                  </div>
                  <div className={classNames("font-mono-nums text-sm font-bold", mine ? "text-rose-400" : "text-emerald-400")}>{mine ? "-" : "+"}{fmtCredits(t.amount)}</div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
