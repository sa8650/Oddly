import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { useAuth } from "../lib/auth";
import { credits, signedCredits, dateTime, shares as fmtShares } from "../lib/format";
import { Button, EmptyState, Notice, Panel, Spinner, StatusBadge, Tabs } from "../lib/ui";
import { MyOrdersTable } from "./MarketDetail";
import { useState } from "react";

type Tab = "overview" | "open" | "closed" | "orders" | "order-history" | "trades" | "transactions" | "transfers" | "pnl";

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "open", label: "Open positions" },
  { id: "closed", label: "Closed positions" },
  { id: "orders", label: "Open orders" },
  { id: "order-history", label: "Order history" },
  { id: "trades", label: "Trades" },
  { id: "transactions", label: "Transactions" },
  { id: "transfers", label: "Transfers" },
  { id: "pnl", label: "Profit & loss" },
];

export function Portfolio() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab") as Tab | null;
  const tab: Tab = TABS.some((t) => t.id === raw) ? (raw as Tab) : "overview";
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-xl font-semibold">Portfolio</h1>
      <Tabs value={tab} onChange={(v) => setParams(v === "overview" ? {} : { tab: v }, { replace: true })} items={TABS} label="Portfolio sections" />
      {tab === "overview" && <Overview />}
      {tab === "open" && <Positions scope="open" />}
      {tab === "closed" && <Positions scope="closed" />}
      {tab === "orders" && <Orders scope="open" />}
      {tab === "order-history" && <Orders scope="all" />}
      {tab === "trades" && <TradesTab />}
      {tab === "transactions" && <Transactions />}
      {tab === "transfers" && <Transfers />}
      {tab === "pnl" && <Pnl />}
    </div>
  );
}

function Overview() {
  const { wallet } = useAuth();
  const pos = useAsync(() => api<{ positions: any[] }>("/api/me/positions?scope=open", { method: "GET" }), []);
  const closed = useAsync(() => api<{ positions: any[] }>("/api/me/positions?scope=closed", { method: "GET" }), []);
  const openValue = (pos.data?.positions ?? []).reduce((s, p) => s + (p.marketValueUnits ?? 0), 0);
  const cost = (pos.data?.positions ?? []).reduce((s, p) => s + (p.costUnits ?? 0), 0);
  const unrealized = (pos.data?.positions ?? []).reduce((s, p) => s + (p.unrealizedUnits ?? 0), 0);
  const realized = [...(pos.data?.positions ?? []), ...(closed.data?.positions ?? [])].reduce((s, p) => s + (p.realizedUnits ?? 0), 0);
  const stats = [
    { label: "Available", value: wallet ? credits(wallet.availableUnits) : "—" },
    { label: "Reserved for orders", value: wallet ? credits(wallet.reservedUnits) : "—" },
    { label: "Positions value", value: pos.data ? credits(openValue) : "—" },
    { label: "Unrealized P/L", value: pos.data ? signedCredits(unrealized) : "—", tone: unrealized > 0 ? "text-yes" : unrealized < 0 ? "text-no" : "" },
    { label: "Realized P/L", value: pos.data ? signedCredits(realized) : "—", tone: realized > 0 ? "text-yes" : realized < 0 ? "text-no" : "" },
    { label: "Cost basis", value: pos.data ? credits(cost) : "—" },
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-px bg-border border border-border rounded-sm overflow-hidden">
        {stats.map((s) => (
          <div key={s.label} className="bg-surface p-3">
            <div className="text-xs text-ink-2">{s.label}</div>
            <div className={`text-xl font-semibold tabular mt-1 ${s.tone ?? "text-ink"}`}>
              {s.value} <span className="text-xs font-normal text-ink-3">Credits</span>
            </div>
          </div>
        ))}
      </div>
      <Panel title="Open positions">
        <Positions scope="open" compact />
      </Panel>
    </div>
  );
}

function Positions({ scope, compact }: { scope: "open" | "closed"; compact?: boolean }) {
  const { data, error, loading } = useAsync(() => api<{ positions: any[] }>(`/api/me/positions?scope=${scope}`, { method: "GET" }), [scope]);
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  const rows = data?.positions ?? [];
  if (rows.length === 0)
    return <EmptyState title={scope === "open" ? "No open positions" : "No closed positions"} body={scope === "open" ? "Positions appear here after your orders fill." : "Positions appear here after a market settles."} />;
  const list = compact ? rows.slice(0, 10) : rows;
  return (
    <div className="panel overflow-x-auto">
      <table>
        <thead>
          <tr>
            <th>Market</th><th>Outcome</th><th className="text-right">Shares</th><th className="text-right">Avg price</th>
            <th className="text-right">Cost</th><th className="text-right">Value</th><th className="text-right">P/L</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {list.map((p) => {
            const pl = scope === "open" ? p.unrealizedUnits : p.realizedUnits;
            return (
              <tr key={`${p.marketId}-${p.outcome}`}>
                <td className="min-w-[180px]"><Link to={`/markets/${p.marketSlug}`} className="text-ink hover:underline">{p.question}</Link>
                  {p.marketStatus !== "OPEN" && <div className="mt-0.5"><StatusBadge status={p.marketStatus} /></div>}
                </td>
                <td className={p.outcome === "YES" ? "text-yes" : "text-no"}>{p.outcome}</td>
                <td className="text-right">{fmtShares(p.shares)}</td>
                <td className="text-right">{p.avgPriceUnits !== null ? `${p.avgPriceUnits}¢` : "—"}</td>
                <td className="text-right">{credits(p.costUnits)}</td>
                <td className="text-right">{p.marketValueUnits !== null && p.marketValueUnits !== undefined ? credits(p.marketValueUnits) : "—"}</td>
                <td className={`text-right ${pl > 0 ? "text-yes" : pl < 0 ? "text-no" : ""}`}>{pl !== null && pl !== undefined ? signedCredits(pl) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Orders({ scope }: { scope: "open" | "all" }) {
  const { data, error, loading, reload } = useAsync(() => api<{ orders: any[] }>(`/api/me/orders${scope === "open" ? "?scope=open" : ""}`, { method: "GET" }), [scope]);
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  const rows = data?.orders ?? [];
  if (rows.length === 0) return <EmptyState title={scope === "open" ? "No open orders" : "No orders yet"} body="Orders you place on a market appear here." />;
  return (
    <div className="panel p-3 overflow-x-auto">
      <MyOrdersTable orders={rows} onChange={reload} showMarket />
    </div>
  );
}

function TradesTab() {
  const { data, error, loading } = useAsync(() => api<{ trades: any[] }>("/api/me/trades", { method: "GET" }), []);
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  const rows = data?.trades ?? [];
  if (rows.length === 0) return <EmptyState title="No trades yet" body="Your fills are listed here." />;
  return (
    <div className="panel overflow-x-auto">
      <table>
        <thead><tr><th>Time</th><th>Market</th><th>Side</th><th className="text-right">Price</th><th className="text-right">Shares</th><th className="text-right">Amount</th></tr></thead>
        <tbody className="tabular">
          {rows.map((t) => (
            <tr key={t.id}>
              <td className="text-ink-2">{dateTime(t.createdAt)}</td>
              <td><Link to={`/markets/${t.marketSlug}`} className="hover:underline">{t.question}</Link></td>
              <td>{t.side === "BUY" ? "Buy" : "Sell"} <span className={t.outcome === "YES" ? "text-yes" : "text-no"}>{t.outcome}</span></td>
              <td className="text-right">{t.priceUnits}¢</td>
              <td className="text-right">{fmtShares(t.shares)}</td>
              <td className="text-right">{credits(t.priceUnits * t.shares)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const LEDGER_LABEL: Record<string, string> = {
  SIGNUP_REWARD: "Signup reward",
  PROMO_GRANT: "Promotional grant",
  ADMIN_CREDIT: "Admin credit",
  ADMIN_DEBIT: "Admin debit",
  ORDER_RESERVE: "Order reserve",
  ORDER_RELEASE: "Reserve released",
  TRADE_BUY: "Trade buy",
  TRADE_SELL: "Trade sell",
  FEE: "Fee",
  FUNDING_CREDIT: "Funding credit",
  WITHDRAWAL_RESERVE: "Withdrawal reserve",
  WITHDRAWAL_RELEASE: "Withdrawal released",
  WITHDRAWAL_PAID: "Withdrawal paid",
  TRANSFER_OUT: "Transfer sent",
  TRANSFER_IN: "Transfer received",
  SETTLEMENT_PAYOUT: "Settlement payout",
  SETTLEMENT_REFUND: "Settlement refund",
  MINT_COLLATERAL: "Pair collateral",
  BURN_COLLATERAL: "Pair collateral returned",
};

function Transactions() {
  const [cursor, setCursor] = useState<number | null>(null);
  const { data, error, loading } = useAsync(
    () => api<{ entries: any[]; nextBefore: number | null }>(`/api/me/ledger${cursor ? `?before=${cursor}` : ""}`, { method: "GET" }),
    [cursor]
  );
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  const rows = data?.entries ?? [];
  if (rows.length === 0) return <EmptyState title="No transactions yet" body="Credit movements appear here as an append-only ledger." />;
  return (
    <div className="flex flex-col gap-2">
      <div className="panel overflow-x-auto">
        <table>
          <thead><tr><th>Time</th><th>Type</th><th>Detail</th><th className="text-right">Amount</th><th className="text-right">Available after</th></tr></thead>
          <tbody className="tabular">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="text-ink-2 whitespace-nowrap">{dateTime(r.createdAt)}</td>
                <td>{LEDGER_LABEL[r.type] ?? r.type}</td>
                <td className="text-ink-2">{r.marketQuestion ? <Link to={`/markets/${r.marketSlug}`} className="hover:underline">{r.marketQuestion}</Link> : r.memo ?? "—"}</td>
                <td className={`text-right ${r.deltaAvailable + r.deltaReserved > 0 ? "text-yes" : r.deltaAvailable + r.deltaReserved < 0 ? "text-no" : ""}`}>{signedCredits(r.amountUnits)}</td>
                <td className="text-right">{credits(r.newAvailable)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data?.nextBefore && (
        <button className="btn btn-outline self-start" onClick={() => setCursor(data.nextBefore)}>Older entries</button>
      )}
    </div>
  );
}

function Transfers() {
  const { wallet, refresh } = useAuth();
  const { data, error, loading, reload } = useAsync(() => api<{ transfers: any[] }>("/api/me/transfers", { method: "GET" }), []);
  if (loading && !data) return <Spinner />;
  return (
    <div className="flex flex-col gap-3">
      {!wallet?.transfersEnabled && <Notice>Transfers between users are turned off right now.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {wallet?.transfersEnabled && <TransferForm onDone={async () => { reload(); await refresh(); }} />}
      {(data?.transfers.length ?? 0) === 0 ? (
        <EmptyState title="No transfers" body="Transfers you send or receive are listed here with a receipt code." />
      ) : (
        <div className="panel overflow-x-auto">
          <table>
            <thead><tr><th>Time</th><th>Direction</th><th>With</th><th className="text-right">Amount</th><th>Receipt</th></tr></thead>
            <tbody className="tabular">
              {data!.transfers.map((t) => (
                <tr key={t.id}>
                  <td className="text-ink-2">{dateTime(t.createdAt)}</td>
                  <td>{t.direction === "OUT" ? "Sent" : "Received"}</td>
                  <td>{t.counterpartyPublicId}</td>
                  <td className={`text-right ${t.direction === "OUT" ? "text-no" : "text-yes"}`}>{t.direction === "OUT" ? "-" : "+"}{credits(t.amountUnits)}</td>
                  <td className="font-mono text-xs">{t.receiptCode}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TransferForm({ onDone }: { onDone: () => void }) {
  const [pid, setPid] = useState("");
  const [recipient, setRecipient] = useState<any>(null);
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lookup = async () => {
    setErr(null);
    setRecipient(null);
    try {
      const r = await api<{ recipient: any }>(`/api/transfers/lookup?publicId=${encodeURIComponent(pid)}`, { method: "GET" });
      if (!r.recipient) setErr("No active account has that User ID.");
      else setRecipient(r.recipient);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Lookup failed.");
    }
  };
  const send = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const key = crypto.randomUUID();
      const r = await api<{ receipt: { code: string; amountUnits: number } }>("/api/me/transfers", {
        body: { recipientPublicId: pid, amountCredits: Number(amount), memo, idempotencyKey: key },
      });
      setMsg(`Sent ${credits(r.receipt.amountUnits)} Credits. Receipt ${r.receipt.code}.`);
      setAmount("");
      setMemo("");
      setRecipient(null);
      setPid("");
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Transfer failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Send Credits">
      <div className="flex flex-col gap-3 max-w-md">
        <div className="flex gap-2 items-end">
          <label className="flex-1 flex flex-col gap-1">
            <span className="label">Recipient User ID</span>
            <input inputMode="numeric" maxLength={8} value={pid} onChange={(e) => setPid(e.target.value.replace(/\D/g, ""))} className="tabular" />
          </label>
          <button className="btn btn-outline" disabled={pid.length !== 8} onClick={lookup}>Look up</button>
        </div>
        {recipient && <p className="text-base text-ink-2">Sending to <span className="text-ink">{recipient.username ?? recipient.displayName ?? recipient.publicId}</span> ({recipient.publicId})</p>}
        <Field label="Amount (Credits)" hint="Whole Credits only.">
          <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))} className="tabular" />
        </Field>
        <Field label="Memo (optional)">
          <input value={memo} maxLength={140} onChange={(e) => setMemo(e.target.value)} />
        </Field>
        {err && <Notice tone="error">{err}</Notice>}
        {msg && <Notice tone="success">{msg}</Notice>}
        <Button variant="primary" loading={busy} disabled={!recipient || !amount || busy} onClick={send} className="self-start">Send Credits</Button>
      </div>
    </Panel>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

function Pnl() {
  const open = useAsync(() => api<{ positions: any[] }>("/api/me/positions?scope=open", { method: "GET" }), []);
  const closed = useAsync(() => api<{ positions: any[] }>("/api/me/positions?scope=closed", { method: "GET" }), []);
  if (open.loading && !open.data) return <Spinner />;
  const all = [...(open.data?.positions ?? []), ...(closed.data?.positions ?? [])];
  if (all.length === 0) return <EmptyState title="No profit or loss yet" body="Realized and unrealized results appear once you hold or close a position." />;
  return (
    <div className="panel overflow-x-auto">
      <table>
        <thead><tr><th>Market</th><th>Status</th><th className="text-right">Realized</th><th className="text-right">Unrealized</th><th className="text-right">Total</th></tr></thead>
        <tbody className="tabular">
          {all.map((p) => {
            const total = (p.realizedUnits ?? 0) + (p.unrealizedUnits ?? 0);
            return (
              <tr key={`${p.marketId}-${p.outcome}`}>
                <td><Link to={`/markets/${p.marketSlug}`} className="hover:underline">{p.question}</Link> <span className="text-ink-3">{p.outcome}</span></td>
                <td className="text-ink-2">{p.marketStatus === "OPEN" ? "Open" : p.marketStatus}</td>
                <td className={`text-right ${p.realizedUnits > 0 ? "text-yes" : p.realizedUnits < 0 ? "text-no" : ""}`}>{signedCredits(p.realizedUnits ?? 0)}</td>
                <td className={`text-right ${(p.unrealizedUnits ?? 0) > 0 ? "text-yes" : (p.unrealizedUnits ?? 0) < 0 ? "text-no" : ""}`}>{p.unrealizedUnits == null ? "—" : signedCredits(p.unrealizedUnits)}</td>
                <td className={`text-right ${total > 0 ? "text-yes" : total < 0 ? "text-no" : ""}`}>{signedCredits(total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

