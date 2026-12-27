import { useParams, Link, useNavigate } from "react-router-dom";
import { useEffect, useState, useCallback, lazy, Suspense } from "react";
import { api, ApiError, newKey } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { useAuth } from "../lib/auth";
import { credits, closesIn, dateTime, timeAgo, shortDate, shares as fmtShares, volume } from "../lib/format";
import { Button, EmptyState, Field, Notice, Panel, Spinner, StatusBadge, Tabs } from "../lib/ui";
import type { Point } from "../components/Chart";

const PriceChart = lazy(() => import("../components/Chart").then((m) => ({ default: m.PriceChart })));
import { useSiteSettings } from "../lib/settings";

interface Market {
  id: string;
  slug: string;
  question: string;
  description: string;
  status: string;
  category: { slug: string; name: string } | null;
  closesAt: number;
  resolutionCriteria: string;
  resolutionSource: string;
  yesPrice: number | null;
  noPrice: number | null;
  change24h: number | null;
  volumeUnits: number;
  tradeCount: number;
  participants: number;
  commentCount: number;
  lastTradeAt: number | null;
  outcome: string | null;
  resolutionExplanation: string | null;
  resolutionEvidenceUrl: string | null;
  resolvedAt: number | null;
  imageUrl: string | null;
  bannerUrl: string | null;
  resolution: { outcome: string; explanation: string; evidenceUrl: string | null; at: number } | null;
}

interface Book {
  yes: { bids: { price: number; shares: number; orders: number }[]; asks: { price: number; shares: number; orders: number }[] };
  bestBid: number | null;
  bestAsk: number | null;
  lastPrice: number | null;
}

interface Quote {
  requestedShares: number;
  fillableShares: number;
  unfilledShares: number;
  averagePrice: number | null;
  notionalUnits: number;
  estimatedFeeUnits: number;
  reserveUnits: number;
  maxPrice?: number;
  warning?: string | null;
}

export function MarketDetail() {
  const { slug = "" } = useParams();
  const { data: mk, error, loading, reload } = useAsync(() => api<{ market: Market }>(`/api/markets/${encodeURIComponent(slug)}`, { method: "GET" }).then((r) => r.market), [slug]);

  if (loading && !mk) return <Spinner />;
  if (error || !mk) return <EmptyState title="Market not found" body={error ?? undefined} action={<Link to="/" className="btn btn-outline">Back to markets</Link>} />;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-3 min-w-0">
          <Header market={mk} />
          <Chart market={mk} />
          <section className="panel p-3 text-base text-ink-2 flex flex-col gap-2">
            <p className="whitespace-pre-line">{mk.description || "No description provided."}</p>
            <div>
              <div className="label mb-0.5">Resolution criteria</div>
              <p className="whitespace-pre-line text-ink">{mk.resolutionCriteria}</p>
            </div>
            <div>
              <div className="label mb-0.5">Resolution source</div>
              <p className="text-ink">{mk.resolutionSource}</p>
            </div>
            <div className="text-xs text-ink-3 tabular flex gap-3 flex-wrap">
              <span>Volume {credits(mk.volumeUnits)} Credits</span>
              <span>{mk.tradeCount} trades</span>
              <span>{mk.participants} traders</span>
              <span>Closes {dateTime(mk.closesAt)}</span>
            </div>
          </section>
          <ResolutionBox market={mk} onChange={reload} />
          <OrdersAndTrades market={mk} />
          <Comments market={mk} />
        </div>
        <aside className="flex flex-col gap-3 lg:sticky lg:top-16 lg:self-start">
          <Ticket market={mk} onPlaced={reload} />
          <BookPanel market={mk} />
        </aside>
      </div>
    </div>
  );
}

function Header({ market }: { market: Market }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs text-ink-3 flex-wrap">
        {market.category && <span className="text-ink-2">{market.category.name}</span>}
        <StatusBadge status={market.status} />
        {market.status === "OPEN" && <span>{closesIn(market.closesAt)}</span>}
        {market.status === "RESOLVED" && market.outcome && <span className="text-ink-2">Resolved {market.outcome} on {shortDate(market.resolvedAt)}</span>}
      </div>
      <div className="flex items-start gap-3">
        {market.imageUrl && <img src={market.imageUrl} alt="" className="h-14 w-14 rounded-xs object-cover border border-border shrink-0" />}
        <h1 className="text-2xl font-semibold text-ink leading-tight">{market.question}</h1>
      </div>
      <div className="flex gap-4 items-baseline tabular">
        <span className="text-yes text-2xl font-semibold">{market.yesPrice !== null ? `${market.yesPrice}%` : "—"}</span>
        <span className="text-ink-2 text-base">chance of YES</span>
        {market.change24h !== null && market.change24h !== 0 && (
          <span className={`text-base ${market.change24h > 0 ? "text-yes" : "text-no"}`}>
            {market.change24h > 0 ? "+" : ""}
            {market.change24h} in 24h
          </span>
        )}
      </div>
    </div>
  );
}

function Chart({ market }: { market: Market }) {
  const [range, setRange] = useState<"1H" | "6H" | "1D" | "1W" | "1M" | "ALL">("1D");
  const { data, loading, error } = useAsync(
    () => api<{ series: { t: number; yes: number | null; no: number | null }[] }>(`/api/markets/${market.id}/history?range=${range}`, { method: "GET" }),
    [market.id, range]
  );
  const points: Point[] = (data?.series ?? []).map((p) => ({ t: p.t, yes: p.yes, no: p.no }));
  return (
    <Panel
      title="YES price"
      action={
        <div className="flex gap-0.5" role="group" aria-label="Chart range">
          {(["1H", "6H", "1D", "1W", "1M", "ALL"] as const).map((r) => (
            <button key={r} aria-pressed={range === r} onClick={() => setRange(r)} className={`btn h-6 px-1.5 text-xs ${range === r ? "btn-outline text-ink" : "btn-ghost"}`}>
              {r}
            </button>
          ))}
        </div>
      }
    >
      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <Notice tone="error">{error}</Notice>
      ) : (
        <Suspense fallback={<Spinner />}>
          <PriceChart points={points} range={range} />
        </Suspense>
      )}
    </Panel>
  );
}

function ResolutionBox({ market, onChange }: { market: Market; onChange: () => void }) {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  if (market.status !== "RESOLVED" || !market.resolution) return null;
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/markets/${market.id}/dispute`, { method: "POST", body: { reason } });
      setDone(true);
      onChange();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not file the dispute.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Resolution">
      <div className="flex flex-col gap-2 text-base">
        <p>
          Outcome: <span className="font-semibold text-ink">{market.resolution.outcome}</span> · {dateTime(market.resolution.at)}
        </p>
        <p className="text-ink-2 whitespace-pre-line">{market.resolution.explanation}</p>
        {market.resolution.evidenceUrl && (
          <a href={market.resolution.evidenceUrl} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline break-all">
            Evidence
          </a>
        )}
        {me && !done && !open && (
          <div>
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>File a dispute</Button>
          </div>
        )}
        {open && !done && (
          <div className="flex flex-col gap-2 mt-1">
            <Field label="Why is this resolution wrong?" hint="Explain with a source. Disputes are reviewed by an administrator." error={err}>
              <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="!h-auto py-2" maxLength={2000} />
            </Field>
            <div className="flex gap-2">
              <Button variant="primary" size="sm" loading={busy} disabled={reason.trim().length < 10} onClick={submit}>Submit dispute</Button>
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        )}
        {done && <Notice tone="success">Dispute received. An administrator will review it.</Notice>}
      </div>
    </Panel>
  );
}

function Ticket({ market, onPlaced }: { market: Market; onPlaced: () => void }) {
  const { me, wallet, refresh } = useAuth();
  const navigate = useNavigate();
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [outcome, setOutcome] = useState<"YES" | "NO">("YES");
  const [kind, setKind] = useState<"LIMIT" | "MARKET">("LIMIT");
  const [price, setPrice] = useState<number>(50);
  const [sharesInput, setSharesInput] = useState("10");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keyState, setKeyState] = useState(() => newKey());
  const sharesN = Number(sharesInput);
  const validShares = Number.isInteger(sharesN) && sharesN >= 1;
  const priceForQuote = kind === "MARKET" ? (side === "BUY" ? 99 : 1) : price;
  const open = market.status === "OPEN";

  useEffect(() => {
    if (!validShares || !open) {
      setQuote(null);
      return;
    }
    const t = setTimeout(() => {
      const sp = new URLSearchParams({ outcome, side, price: String(priceForQuote), shares: String(sharesN), kind });
      api<{ quote: Quote }>(`/api/markets/${market.id}/quote?${sp.toString()}`, { method: "GET" })
        .then((r) => {
          setQuote(r.quote);
          setQuoteErr(null);
        })
        .catch((e) => {
          setQuote(null);
          setQuoteErr(e instanceof ApiError ? e.message : "Quote unavailable.");
        });
    }, 200);
    return () => clearTimeout(t);
  }, [market.id, outcome, side, priceForQuote, sharesN, kind, validShares, open]);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const body: Record<string, unknown> = { outcome, side, kind, shares: sharesN, idempotencyKey: keyState };
      if (kind === "LIMIT") body.price = price;
      const res = await api<{ order: { status: string; filledShares: number; shares: number }; message?: string }>(`/api/markets/${market.id}/orders`, { method: "POST", body });
      setMsg(res.message ?? `Order ${res.order.status.toLowerCase()}.`);
      setKeyState(newKey());
      onPlaced();
      await refresh();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Order was not placed.");
    } finally {
      setBusy(false);
    }
  };

  const cost = quote ? quote.reserveUnits : 0;
  const hasEnough = wallet ? wallet.availableUnits >= cost : false;
  const actionLabel = `${side === "BUY" ? "Buy" : "Sell"} ${outcome}`;

  return (
    <Panel title="Trade">
      {!open ? (
        <Notice>Trading is {market.status === "RESOLVED" ? "closed. This market has resolved." : `unavailable (${market.status.toLowerCase().replace(/_/g, " ")}).`}</Notice>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-1" role="group" aria-label="Side">
            {(["BUY", "SELL"] as const).map((s) => (
              <button key={s} aria-pressed={side === s} onClick={() => setSide(s)} className={`btn h-8 ${side === s ? "btn-outline text-ink" : "btn-ghost"}`}>
                {s === "BUY" ? "Buy" : "Sell"}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1" role="group" aria-label="Outcome">
            <button aria-pressed={outcome === "YES"} onClick={() => setOutcome("YES")} className={`btn h-9 ${outcome === "YES" ? "btn-yes" : "btn-outline text-yes"}`}>
              Yes {market.yesPrice ?? "—"}¢
            </button>
            <button aria-pressed={outcome === "NO"} onClick={() => setOutcome("NO")} className={`btn h-9 ${outcome === "NO" ? "btn-no" : "btn-outline text-no"}`}>
              No {market.noPrice ?? "—"}¢
            </button>
          </div>
          <Tabs value={kind} onChange={(v) => setKind(v)} items={[{ id: "LIMIT" as const, label: "Limit" }, { id: "MARKET" as const, label: "Market" }]} label="Order type" />
          {kind === "LIMIT" && (
            <Field label="Limit price (¢)" hint="Between 1 and 99 cents per share.">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={99}
                step={1}
                value={price}
                onChange={(e) => setPrice(Math.round(Number(e.target.value)))}
                className="tabular"
              />
            </Field>
          )}
          <Field label="Shares" error={!validShares && sharesInput !== "" ? "Enter a whole number of shares." : null}>
            <input type="number" inputMode="numeric" min={1} step={1} value={sharesInput} onChange={(e) => setSharesInput(e.target.value)} className="tabular" />
          </Field>
          <div className="text-base tabular flex flex-col gap-1 border-t border-border pt-2">
            {quoteErr && <span className="text-no text-sm">{quoteErr}</span>}
            {quote && (
              <>
                <Row label="Fillable now" value={`${fmtShares(quote.fillableShares)} of ${fmtShares(quote.requestedShares)}`} />
                <Row label="Average price" value={quote.averagePrice !== null ? `${quote.averagePrice}¢` : "—"} />
                <Row label="Estimated fee" value={`${credits(quote.estimatedFeeUnits)} Credits`} />
                <Row label={side === "BUY" ? "Reserve" : "Shares reserved"} value={side === "BUY" ? `${credits(quote.reserveUnits)} Credits` : fmtShares(quote.requestedShares)} />
                {quote.warning && <span className="text-warn text-sm">{quote.warning}</span>}
              </>
            )}
            {me && wallet && side === "BUY" && quote && (
              <Row label="Available" value={`${credits(wallet.availableUnits)} Credits`} tone={hasEnough ? undefined : "text-no"} />
            )}
          </div>
          {err && <Notice tone="error">{err}</Notice>}
          {msg && <Notice tone="success">{msg}</Notice>}
          {!me ? (
            <Button variant="primary" onClick={() => navigate(`/login?next=/markets/${market.slug}`)}>Log in to trade</Button>
          ) : me.tradingRestricted ? (
            <Notice tone="warn">Trading is restricted on this account.</Notice>
          ) : (
            <Button
              variant={outcome === "YES" ? "yes" : "no"}
              loading={busy}
              disabled={!validShares || !quote || (side === "BUY" && !hasEnough) || quote.fillableShares === 0 && kind === "MARKET"}
              onClick={submit}
            >
              {actionLabel}
            </Button>
          )}
          <p className="text-xs text-ink-3">Price protection: market orders stop at the best available price and never fill beyond the limit you see in the quote.</p>
        </div>
      )}
    </Panel>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-ink-2">{label}</span>
      <span className={tone ?? "text-ink"}>{value}</span>
    </div>
  );
}

function BookPanel({ market }: { market: Market }) {
  const { data, loading, error } = useAsync(() => api<Book>(`/api/markets/${market.id}/book`, { method: "GET" }), [market.id, market.lastTradeAt]);
  if (loading && !data) return <Panel title="Order book"><Spinner /></Panel>;
  if (error && !data) return <Panel title="Order book"><Notice tone="error">{error}</Notice></Panel>;
  const bids = data?.yes.bids ?? [];
  const asks = data?.yes.asks ?? [];
  const empty = bids.length === 0 && asks.length === 0;
  const maxShares = Math.max(1, ...bids.slice(0, 10).map((b) => b.shares), ...asks.slice(0, 10).map((a) => a.shares));
  const spread = data?.bestBid != null && data?.bestAsk != null ? data.bestAsk - data.bestBid : null;
  const mid = data?.bestBid != null && data?.bestAsk != null ? Math.round(((data.bestBid + data.bestAsk) / 2) * 10) / 10 : null;
  const depthRow = (price: number, shares: number, side: "bid" | "ask") => (
    <div key={`${side}${price}`} className="relative grid grid-cols-[52px_1fr_64px] items-center px-1 py-[3px] text-base tabular">
      <span
        aria-hidden
        className={`absolute inset-y-[2px] right-1 rounded-[3px] ${side === "bid" ? "bg-yes/10" : "bg-no/10"}`}
        style={{ width: `${Math.max(4, Math.round((shares / maxShares) * 100))}%` }}
      />
      <span className={`relative ${side === "bid" ? "text-yes" : "text-no"}`}>{price}¢</span>
      <span className="relative text-right text-ink-2">{fmtShares(shares)}</span>
      <span className="relative" />
    </div>
  );
  return (
    <Panel title="Order book" className="!p-0">
      <div className="p-3">
        {empty ? (
          <p className="text-base text-ink-2">No open orders yet. Place a limit order to start the book.</p>
        ) : (
          <>
            <div className="grid grid-cols-[52px_1fr_64px] px-1 pb-1 text-xs text-ink-3">
              <span>Price</span><span className="text-right">Shares</span><span>Depth</span>
            </div>
            {asks.slice(0, 10).reverse().map((a) => depthRow(a.price, a.shares, "ask"))}
            <div className="flex items-center justify-between gap-2 border-t border-b border-border my-1.5 py-1.5 px-1 text-sm tabular">
              <span className="text-ink-3">Spread {spread !== null ? `${spread}¢` : "—"}</span>
              <span className="text-ink-2">
                Mid {mid !== null ? `${mid}¢` : "—"} · Last <span className="text-ink">{data?.lastPrice != null ? `${data.lastPrice}¢` : "—"}</span>
              </span>
            </div>
            {bids.slice(0, 10).map((b) => depthRow(b.price, b.shares, "bid"))}
            <div className="flex justify-between gap-2 pt-2 text-base tabular">
              <span className="text-ink-2">Best bid <span className="text-yes">{data?.bestBid != null ? `${data.bestBid}¢` : "—"}</span></span>
              <span className="text-ink-2">Best ask <span className="text-no">{data?.bestAsk != null ? `${data.bestAsk}¢` : "—"}</span></span>
            </div>
          </>
        )}
        <p className="text-xs text-ink-3 mt-2">Bids buy YES. Asks sell YES. A NO price is 100 minus the YES price. Bars show relative size at each price.</p>
      </div>
    </Panel>
  );
}

function OrdersAndTrades({ market }: { market: Market }) {
  const { me } = useAuth();
  const [tab, setTab] = useState<"trades" | "mine">("trades");
  const trades = useAsync(() => api<{ trades: { id: string; yes_price: number; shares: number; pair_type: string; created_at: number }[] }>(`/api/markets/${market.id}/trades`, { method: "GET" }), [market.id, market.lastTradeAt]);
  const mine = useAsync(
    () => (me ? api<{ orders: any[] }>("/api/me/orders", { method: "GET" }) : Promise.resolve({ orders: [] })),
    [me?.publicId, market.lastTradeAt]
  );
  const myOrders = (mine.data?.orders ?? []).filter((o) => o.marketId === market.id);
  const items = [{ id: "trades" as const, label: "Recent trades" }, ...(me ? [{ id: "mine" as const, label: "My orders" }] : [])];
  return (
    <Panel title={<Tabs value={tab} onChange={setTab} items={items} label="Trade activity" />} className="!p-0">
      <div className="p-3">
        {tab === "trades" &&
          (trades.loading && !trades.data ? (
            <Spinner />
          ) : (trades.data?.trades.length ?? 0) === 0 ? (
            <p className="text-base text-ink-2">No trades yet.</p>
          ) : (
            <table>
              <thead>
                <tr><th>Time</th><th className="text-right">Price</th><th className="text-right">Shares</th><th className="text-right hidden sm:table-cell">Type</th></tr>
              </thead>
              <tbody className="tabular">
                {trades.data!.trades.slice(0, 50).map((t) => (
                  <tr key={t.id}>
                    <td className="text-ink-2">{timeAgo(t.created_at)}</td>
                    <td className="text-right">YES {t.yes_price}¢</td>
                    <td className="text-right">{fmtShares(t.shares)}</td>
                    <td className="text-right text-ink-2 hidden sm:table-cell">{t.pair_type === "MINT" ? "New pair" : t.pair_type === "BURN" ? "Pair closed" : "Transfer"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        {tab === "mine" &&
          (myOrders.length === 0 ? (
            <p className="text-base text-ink-2">You have no orders on this market.</p>
          ) : (
            <MyOrdersTable orders={myOrders} onChange={mine.reload} />
          ))}
      </div>
    </Panel>
  );
}

export function MyOrdersTable({ orders, onChange, showMarket }: { orders: any[]; onChange: () => void; showMarket?: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  const cancel = useCallback(
    async (id: string) => {
      setErr(null);
      try {
        await api(`/api/orders/${id}/cancel`, { method: "POST", body: {} });
        onChange();
      } catch (e) {
        setErr(e instanceof ApiError ? e.message : "Could not cancel.");
      }
    },
    [onChange]
  );
  return (
    <div className="overflow-x-auto">
      {err && <Notice tone="error">{err}</Notice>}
      <table className="mt-2">
        <thead>
          <tr>
            {showMarket && <th>Market</th>}<th>Order</th><th className="text-right">Price</th><th className="text-right">Filled</th><th>Status</th><th className="text-right">Placed</th><th />
          </tr>
        </thead>
        <tbody className="tabular">
          {orders.map((o) => (
            <tr key={o.id}>
              {showMarket && <td className="min-w-[160px]">{o.marketSlug ? <Link to={`/markets/${o.marketSlug}`} className="hover:underline">{o.marketQuestion}</Link> : "—"}</td>}
              <td>{o.side === "BUY" ? "Buy" : "Sell"} {o.outcome} · {o.kind === "MARKET" ? "Market" : `${o.price}¢`}</td>
              <td className="text-right">{o.kind === "MARKET" ? "—" : `${o.price}¢`}</td>
              <td className="text-right">{fmtShares(o.filledShares)} / {fmtShares(o.shares)}</td>
              <td><StatusBadge status={o.status} /></td>
              <td className="text-right text-ink-2">{timeAgo(o.createdAt)}</td>
              <td className="text-right">
                {(o.status === "OPEN" || o.status === "PARTIAL") && (
                  <Button variant="ghost" size="sm" onClick={() => cancel(o.id)}>Cancel</Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Comments({ market }: { market: Market }) {
  const { me } = useAuth();
  const { settings } = useSiteSettings();
  const [sort, setSort] = useState<"new" | "top">("new");
  const { data, error, loading, reload } = useAsync(
    () => api<{ comments: any[] }>(`/api/markets/${market.id}/comments?sort=${sort}`, { method: "GET" }),
    [market.id, sort, me?.publicId]
  );
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const disabled = settings && !settings.commentsEnabled;

  const post = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/markets/${market.id}/comments`, { method: "POST", body: { body: text } });
      setText("");
      reload();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not post the comment.");
    } finally {
      setBusy(false);
    }
  };
  const like = async (id: string) => {
    try {
      await api(`/api/comments/${id}/like`, { method: "POST", body: {} });
      reload();
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : "Could not like.");
    }
  };
  const report = async (id: string) => {
    try {
      const r = await api<{ message: string }>(`/api/comments/${id}/report`, { method: "POST", body: { reason } });
      setNotice(r.message);
      setReportId(null);
      setReason("");
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : "Could not report.");
    }
  };

  return (
    <Panel
      title={`Comments (${market.commentCount})`}
      action={
        <div className="flex gap-1">
          {(["new", "top"] as const).map((s) => (
            <button key={s} aria-pressed={sort === s} onClick={() => setSort(s)} className={`btn h-6 px-1.5 text-xs ${sort === s ? "btn-outline text-ink" : "btn-ghost"}`}>
              {s === "new" ? "Newest" : "Top"}
            </button>
          ))}
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {disabled ? (
          <Notice>Comments are turned off.</Notice>
        ) : me ? (
          <div className="flex flex-col gap-2">
            <label className="sr-only" htmlFor="comment-body">Write a comment</label>
            <textarea id="comment-body" rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder="Share your reasoning" className="!h-auto py-2" />
            {err && <Notice tone="error">{err}</Notice>}
            <div className="flex justify-between items-center">
              <span className="text-xs text-ink-3 tabular">{text.length}/2000</span>
              <Button variant="primary" size="sm" loading={busy} disabled={text.trim().length === 0} onClick={post}>Post comment</Button>
            </div>
          </div>
        ) : (
          <p className="text-base text-ink-2">
            <Link to={`/login?next=/markets/${market.slug}`} className="text-accent hover:underline">Log in</Link> to comment.
          </p>
        )}
        {notice && <Notice>{notice}</Notice>}
        {loading && !data && <Spinner />}
        {error && <Notice tone="error">{error}</Notice>}
        {data && data.comments.length === 0 && <p className="text-base text-ink-2">No comments yet.</p>}
        {data?.comments.map((c) => (
          <article key={c.id} className="border-t border-border pt-2 flex flex-col gap-1" style={{ marginLeft: c.parentId ? 16 : 0 }}>
            <div className="flex items-center gap-2 text-xs text-ink-3">
              <Link to={`/users/${c.author.publicId}`} className="text-ink-2 font-medium hover:text-ink hover:underline">
                {c.author.username ?? `User ${c.author.publicId}`}
              </Link>
              <span className="tabular">{c.author.publicId}</span>
              <span>{timeAgo(c.createdAt)}</span>
            </div>
            <p className={`text-base whitespace-pre-line ${c.hidden ? "text-ink-3 italic" : "text-ink"}`}>{c.hidden ? "This comment was removed by moderators." : c.body}</p>
            <div className="flex gap-3 text-xs text-ink-3">
              <button disabled={!me} onClick={() => like(c.id)} aria-pressed={c.liked} className={`hover:text-ink disabled:cursor-not-allowed ${c.liked ? "text-accent" : ""}`}>
                Like {c.likeCount}
              </button>
              {me && !c.mine && (
                <button onClick={() => setReportId(reportId === c.id ? null : c.id)} className="hover:text-ink">Report</button>
              )}
            </div>
            {reportId === c.id && (
              <div className="flex gap-2 items-end">
                <Field label="Reason">
                  <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Why does this break the rules?" />
                </Field>
                <Button variant="outline" size="sm" disabled={reason.trim().length < 3} onClick={() => report(c.id)}>Send report</Button>
              </div>
            )}
          </article>
        ))}
      </div>
    </Panel>
  );
}

