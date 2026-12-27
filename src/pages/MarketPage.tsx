import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { MarketDetail } from "../lib/types";
import { Badge, Button, Card, EmptyState, Input, Label, Modal, Spinner, StatCard, Tabs } from "../components/ui";
import { PriceChart } from "../components/PriceChart";
import { classNames, fmtCredits, fmtDate, fmtShares, fmtTime, titleCase } from "../lib/utils";
import { ArrowLeft, MessageSquare, Send, ThumbsUp, Shield, Tag, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import { statusBadge } from "../components/MarketCard";

interface CommentItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  body: string;
  likes: number;
  createdAt: number;
  updatedAt: number;
  repliesItems: CommentItem[];
}

const RANGES = ["1H", "6H", "1D", "1W", "1M", "ALL"] as const;

export function MarketPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, isAdmin, refresh: refreshMe } = useAuth();

  const [market, setMarket] = useState<MarketDetail | null>(null);
  const [history, setHistory] = useState<{ t: number; yes: number; no: number }[]>([]);
  const [range, setRange] = useState<(typeof RANGES)[number]>("1D");
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentTotal, setCommentTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // Trade panel
  const [side, setSide] = useState<"YES" | "NO">("YES");
  const [action, setAction] = useState<"BUY" | "SELL">("BUY");
  const [type, setType] = useState<"MARKET" | "LIMIT">("MARKET");
  const [amountType, setAmountType] = useState<"SHARES" | "CREDITS">("SHARES");
  const [amount, setAmount] = useState("100");
  const [limitPrice, setLimitPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [tradeMsg, setTradeMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  // Comments
  const [commentBody, setCommentBody] = useState("");
  const [postingComment, setPostingComment] = useState(false);

  const [confirm, setConfirm] = useState<null | { title: string; body: string; onAccept: () => Promise<void>; danger?: boolean }>(null);

  const load = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const m = await api.get<MarketDetail>(`/api/markets/${id}`);
      setMarket(m);
      const h = await api.get<{ points: { t: number; yes: number; no: number }[] }>(`/api/markets/${id}/history`, { range }).catch(() => ({ points: [] }));
      setHistory(h.points || []);
      const c = await api.get<{ items: CommentItem[]; total: number }>(`/api/markets/${id}/comments`, { page: 1, pageSize: 20 }).catch(() => ({ items: [], total: 0 }));
      setComments(c.items || []);
      setCommentTotal(c.total || 0);
    } catch (e: any) {
      setErr(e?.message || "Failed to load market");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);
  useEffect(() => {
    if (!id) return;
    api.get<{ points: { t: number; yes: number; no: number }[] }>(`/api/markets/${id}/history`, { range })
      .then((d) => setHistory(d.points || []))
      .catch(() => {});
  }, [range, id]);

  const buyCost = useMemo(() => {
    if (!market || !amount) return 0;
    const n = Number(amount) || 0;
    // Rough estimate: at current price
    if (action === "BUY") return Math.round(n * (side === "YES" ? market.yesPriceBps : market.noPriceBps) / 10000);
    return Math.round(n * (side === "YES" ? market.yesPriceBps : market.noPriceBps) / 10000);
  }, [amount, side, action, market]);

  const placeTrade = async () => {
    if (!market) return;
    setTradeMsg(null);
    setBusy(true);
    try {
      const body: any = {
        marketId: market.id,
        side,
        action,
        type,
        amountType,
        amount: Number(amount),
        idempotencyKey: `${market.id}-${action}-${side}-${type}-${Date.now()}`,
      };
      if (type === "LIMIT" && limitPrice) body.limitPrice = Number(limitPrice);
      const res = await api.post<{ filled?: boolean; shares?: number; credits?: number; avgPriceBps?: number }>("/api/orders", body);
      if (res.filled) {
        setTradeMsg({ tone: "ok", text: `Filled ${res.shares?.toFixed(2)} ${side} shares for ${res.credits?.toFixed(2)} credits.` });
      } else {
        setTradeMsg({ tone: "ok", text: `Order placed — awaiting fill.` });
      }
      await refreshMe();
      await load();
    } catch (e: any) {
      setTradeMsg({ tone: "err", text: e?.message || "Trade failed" });
    } finally {
      setBusy(false);
    }
  };

  const postComment = async () => {
    if (!market) return;
    const text = commentBody.trim();
    if (!text) return;
    setPostingComment(true);
    try {
      await api.post(`/api/markets/${market.id}/comments`, { body: text });
      setCommentBody("");
      const c = await api.get<{ items: CommentItem[]; total: number }>(`/api/markets/${market.id}/comments`, { page: 1, pageSize: 20 });
      setComments(c.items || []);
      setCommentTotal(c.total || 0);
      market.comments = (market.comments || 0) + 1;
      setMarket({ ...market });
    } catch (e: any) {
      setErr(e?.message || "Could not post comment");
    } finally {
      setPostingComment(false);
    }
  };

  const likeComment = async (cid: string) => {
    try {
      await api.post(`/api/comments/${cid}/like`);
      loadComments();
    } catch { /* ignore */ }
  };

  const loadComments = async () => {
    if (!id) return;
    const c = await api.get<{ items: CommentItem[]; total: number }>(`/api/markets/${id}/comments`, { page: 1, pageSize: 20 }).catch(() => ({ items: [], total: 0 }));
    setComments(c.items || []);
    setCommentTotal(c.total || 0);
  };

  if (loading) return <div className="flex justify-center py-24"><Spinner /></div>;
  if (err && !market) return <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-300">{err}</div>;
  if (!market) return null;

  const s = statusBadge(market.status);
  const open = market.status === "open";
  const tradable = open && (!market.closesAt || market.closesAt > Date.now() / 1000);

  return (
    <div className="space-y-6">
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground">
        <ArrowLeft size={15} /> Back to markets
      </button>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-3xl">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider" style={{ backgroundColor: `${market.category?.color ?? "#64748b"}22`, color: market.category?.color ?? "#94a3b8" }}>
              {market.category?.name ?? market.category?.slug ?? "—"}
            </span>
            <Badge tone={s.tone as any}>{s.label}</Badge>
            {market.complianceStatus && market.complianceStatus !== "none" && <Badge tone="warning"><Shield size={11} />{market.complianceStatus}</Badge>}
          </div>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">{market.question}</h1>
          {market.shortDescription && <p className="mt-2 text-sm text-muted-foreground">{market.shortDescription}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><Tag size={12} />{fmtDate(market.createdAt)}</span>
            {market.closesAt && <span>Closes {fmtDate(market.closesAt)}</span>}
            {market.resolutionSource && <span>Source · {market.resolutionSource}</span>}
          </div>
        </div>

        {isAdmin && (
          <AdminActions market={market} setConfirm={setConfirm} onDone={load} />
        )}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="YES" value={<span className="text-yes">{market.yesPct?.toFixed(1)}%</span>} sub={`${(market.yesPriceBps / 100).toFixed(1)}¢ per share`} />
        <StatCard label="NO" value={<span className="text-no">{market.noPct?.toFixed(1)}%</span>} sub={`${(market.noPriceBps / 100).toFixed(1)}¢ per share`} />
        <StatCard label="Volume" value={<span className="text-brand-foreground">{fmtCredits(market.volumeTotal)}</span>} sub={`${market.participants} participants`} />
        <StatCard label="Liquidity" value={fmtCredits(market.liquidity)} sub="initial seed" />
      </div>

      {/* Chart + trade */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-bold">Price history</div>
              <Tabs tabs={RANGES.map((r) => ({ id: r, label: r }))} value={range} onChange={setRange} />
            </div>
            <PriceChart points={history} height={220} />
          </Card>

          {/* Resolution box */}
          {market.resolution && (
            <Card className="border-l-4 border-l-brand p-5">
              <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-violet-300">
                <CheckCircle2 size={16} /> Resolution
              </div>
              <div className="mt-2 flex items-baseline gap-3">
                <span className="text-2xl font-extrabold">{market.resolution.outcome}</span>
                {market.resolution.explanation && <span className="text-sm text-muted-foreground">{market.resolution.explanation}</span>}
              </div>
              {market.resolution.evidence_url && (
                <a href={market.resolution.evidence_url} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-sm text-brand underline underline-offset-4 hover:text-violet-300">Evidence</a>
              )}
            </Card>
          )}

          {/* Description */}
          {market.description && (
            <Card className="p-5">
              <div className="mb-2 text-sm font-bold uppercase tracking-wider text-muted-foreground">About</div>
              <p className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap">{market.description}</p>
            </Card>
          )}
          {market.resolutionCriteria && (
            <Card className="p-5">
              <div className="mb-2 text-sm font-bold uppercase tracking-wider text-muted-foreground">Resolution criteria</div>
              <p className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap">{market.resolutionCriteria}</p>
            </Card>
          )}
        </div>

        {/* Trade panel */}
        <div className="space-y-4">
          <Card className="sticky top-20 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold">Place order</h2>
              <Badge tone={open ? "success" : "neutral"}>{open ? "Live" : "Closed"}</Badge>
            </div>

            {tradable ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-bg-subtle p-1">
                  {(["BUY", "SELL"] as const).map((a) => (
                    <button key={a} onClick={() => setAction(a)} className={classNames("h-9 rounded-lg text-sm font-bold transition-all", action === a ? (a === "BUY" ? "bg-yes text-yes-fg" : "bg-no text-no-fg") : "text-muted-foreground hover:text-foreground")}>{a === "BUY" ? "Buy" : "Sell"}</button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-bg-subtle p-1">
                  {(["YES", "NO"] as const).map((s2) => (
                    <button key={s2} onClick={() => setSide(s2)} className={classNames("h-9 rounded-lg text-sm font-bold transition-all", side === s2 ? (s2 === "YES" ? "bg-yes/20 text-yes" : "bg-no/20 text-no") : "text-muted-foreground hover:text-foreground")}>{s2 === "YES" ? "Yes" : "No"}</button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label>Type</Label>
                    <select value={type} onChange={(e) => setType(e.target.value as any)} className="mt-1 h-10 w-full rounded-xl border border-border bg-bg-inset px-3 text-sm">
                      <option value="MARKET">Market</option>
                      <option value="LIMIT">Limit</option>
                    </select>
                  </div>
                  <div>
                    <Label>Amount in</Label>
                    <select value={amountType} onChange={(e) => setAmountType(e.target.value as any)} className="mt-1 h-10 w-full rounded-xl border border-border bg-bg-inset px-3 text-sm">
                      <option value="SHARES">Shares</option>
                      <option value="CREDITS">Credits</option>
                    </select>
                  </div>
                </div>

                <div>
                  <Label>{amountType === "SHARES" ? "Shares" : "Credits"}</Label>
                  <Input type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-1 font-mono-nums" />
                </div>

                {type === "LIMIT" && (
                  <div>
                    <Label>Limit price (per share, $)</Label>
                    <Input type="number" step="0.01" min="0.01" max="1" value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} placeholder={`Current: ${((side === "YES" ? market.yesPriceBps : market.noPriceBps) / 10000).toFixed(2)}`} className="mt-1 font-mono-nums" />
                  </div>
                )}

                <div className="rounded-xl border border-dashed border-border bg-bg-subtle p-3 text-xs text-muted-foreground">
                  <div className="flex justify-between"><span>Est. {action === "BUY" ? "cost" : "proceeds"}</span><span className="font-mono-nums text-foreground">≈ {fmtCredits(buyCost)}</span></div>
                  <div className="mt-1 flex justify-between"><span>Fee</span><span className="font-mono-nums">0</span></div>
                </div>

                {tradeMsg && (
                  <div className={classNames("rounded-lg p-2.5 text-xs font-semibold", tradeMsg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300")}>
                    {tradeMsg.text}
                  </div>
                )}

                <Button
                  variant={action === "BUY" ? "yes" : "no"}
                  size="lg"
                  className="w-full"
                  disabled={busy || !amount || Number(amount) <= 0 || (!user)}
                  onClick={placeTrade}
                >
                  {busy ? <Spinner /> : user ? `${action === "BUY" ? "Buy" : "Sell"} ${side}` : "Log in to trade"}
                </Button>
                {!user && <p className="text-center text-xs text-muted-foreground">You need a signed-in account to trade.</p>}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border bg-muted/40 p-4 text-center text-sm text-muted-foreground">
                Trading is closed for this market.
              </div>
            )}

            {/* Your position / orders */}
            {user && market.myPositions && market.myPositions.length > 0 && (
              <div className="mt-5 border-t border-border pt-4">
                <div className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">Your position</div>
                {market.myPositions.map((p) => (
                  <div key={p.side} className="mb-2 rounded-xl border border-border bg-bg-subtle p-3">
                    <div className="flex items-center justify-between">
                      <Badge tone={p.side === "YES" ? "yes" : "no"}>{p.side}</Badge>
                      <span className="text-sm font-bold font-mono-nums">{fmtShares(p.shares)}</span>
                    </div>
                    <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
                      <span>Avg {(p.avgPriceBps / 10000).toFixed(3)}</span>
                      <span>Realized +{p.realizedCredits.toFixed(2)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {user && market.myOrders && market.myOrders.length > 0 && (
              <div className="mt-4 border-t border-border pt-4">
                <div className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">Your open orders</div>
                {market.myOrders.map((o) => (
                  <div key={o.id} className="mb-2 flex items-center justify-between rounded-xl border border-border bg-bg-subtle p-3 text-sm">
                    <div>
                      <div className="font-semibold">{o.action} {o.side}</div>
                      <div className="text-[11px] text-muted-foreground flex items-center gap-2">
                        <span>{o.type}</span>
                        <span>{fmtShares(o.filledQuantity)} / {fmtShares(o.quantity)}</span>
                      </div>
                    </div>
                    <Badge tone="warning">{o.status}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Comments */}
      <Card className="p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-bold"><MessageSquare size={18} /> Discussion <span className="text-sm font-semibold text-muted-foreground">({commentTotal})</span></h2>
        </div>
        {user ? (
          <div className="mb-4 flex gap-2">
            <textarea
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
              rows={2}
              maxLength={2000}
              placeholder="Add to the discussion…"
              className="flex-1 resize-none rounded-xl border border-border bg-bg-inset px-3.5 py-2.5 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/30"
            />
            <Button onClick={postComment} disabled={postingComment || !commentBody.trim()} size="md">
              {postingComment ? <Spinner /> : <><Send size={14} /> Post</>}
            </Button>
          </div>
        ) : (
          <div className="mb-4 rounded-xl border border-dashed border-border bg-muted/40 p-4 text-center text-sm text-muted-foreground">Log in to join the discussion.</div>
        )}

        {comments.length === 0 ? (
          <EmptyState title="No discussion yet" description="Be the first to comment on this market." />
        ) : (
          <div className="space-y-3">
            {comments.map((c) => (
              <CommentThread key={c.id} comment={c} onLike={likeComment} />
            ))}
          </div>
        )}
      </Card>

      <ConfirmDialog
        confirm={confirm}
        onClose={() => setConfirm(null)}
        onAccept={async () => { const fn = confirm?.onAccept; setConfirm(null); if (fn) await fn(); }}
      />
    </div>
  );
}

function CommentThread({ comment, onLike }: { comment: CommentItem; onLike: (id: string) => void }) {
  return (
    <div className="rounded-xl border border-border bg-bg-subtle p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-500/20 text-sm font-bold text-violet-300">
          {comment.displayName?.[0]?.toUpperCase() ?? "U"}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold">@{comment.username}</span>
            <span className="text-[11px] text-muted-foreground">{fmtTime(comment.createdAt, { relative: true })}</span>
          </div>
          <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{comment.body}</p>
          <div className="mt-2 flex items-center gap-3">
            <button onClick={() => onLike(comment.id)} className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
              <ThumbsUp size={12} /> {comment.likes}
            </button>
          </div>
        </div>
      </div>
      {comment.repliesItems && comment.repliesItems.length > 0 && (
        <div className="mt-3 ml-10 space-y-2 border-l-2 border-border pl-4">
          {comment.repliesItems.map((r) => (
            <div key={r.id} className="flex items-start gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-bold text-muted-foreground">
                {r.displayName?.[0]?.toUpperCase() ?? "U"}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold">@{r.username}</span>
                  <span className="text-[10px] text-muted-foreground">{fmtTime(r.createdAt, { relative: true })}</span>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-foreground/80 whitespace-pre-wrap">{r.body}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ConfirmDialog({ confirm, onClose, onAccept }: { confirm: any; onClose: () => void; onAccept: () => void }) {
  if (!confirm) return null;
  return (
    <Modal open={true} onClose={onClose} title={confirm.title}>
      <p className="text-sm text-muted-foreground">{confirm.body}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant={confirm.danger ? "danger" : "primary"} onClick={onAccept}>Confirm</Button>
      </div>
    </Modal>
  );
}

function AdminActions({ market, setConfirm, onDone }: { market: MarketDetail; setConfirm: (v: any) => void; onDone: () => void }) {
  const { refresh: refreshMe } = useAuth();
  const action = async (path: string, body?: any) => {
    await api.post(path, body);
    await onDone();
    await refreshMe();
  };
  const btn = "rounded-xl border border-border bg-bg-subtle px-3 py-2 text-xs font-bold uppercase tracking-wide text-muted-foreground transition-all hover:border-brand/40 hover:text-foreground";
  const dangerBtn = "rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-bold uppercase tracking-wide text-rose-300 transition-all hover:bg-rose-500/20";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {market.status === "draft" && <button className={btn} onClick={() => setConfirm({ title: "Submit for review?", body: "This will move this market into pending_approval.", onAccept: () => action(`/api/markets/${market.id}/submit`) })}>Submit</button>}
      {(market.status === "pending_approval") && (
        <>
          <button className={btn} onClick={() => setConfirm({ title: "Approve market?", body: "This will publish the market and open it for trading.", onAccept: () => action(`/api/markets/${market.id}/approve`) })}>Approve</button>
          <button className={dangerBtn} onClick={() => setConfirm({ title: "Reject market?", body: "This will reject the market.", onAccept: () => action(`/api/markets/${market.id}/reject`), danger: true })}>Reject</button>
        </>
      )}
      {market.status === "open" && <button className={btn} onClick={() => setConfirm({ title: "Pause market?", body: "Pauses trading for this market.", onAccept: () => action(`/api/markets/${market.id}/pause`) })}>Pause</button>}
      {market.status === "paused" && <button className={btn} onClick={() => setConfirm({ title: "Resume market?", body: "Resumes trading for this market.", onAccept: () => action(`/api/markets/${market.id}/resume`) })}>Resume</button>}
      {(market.status === "open" || market.status === "paused") && <button className={btn} onClick={() => setConfirm({ title: "Close market?", body: "Closes trading (but does not resolve).", onAccept: () => action(`/api/markets/${market.id}/close`) })}>Close</button>}
      {(market.status === "closed" || market.status === "pending_resolution" || market.status === "open") && (
        <>
          <button className={btn} onClick={() => setConfirm({ title: "Resolve YES?", body: "This settles the market. Users holding YES shares get paid out. Cannot be undone.", onAccept: () => action(`/api/markets/${market.id}/resolve`, { outcome: "YES" }) })}>Resolve YES</button>
          <button className={btn} onClick={() => setConfirm({ title: "Resolve NO?", body: "Settles the market — YES holders lose, NO holders win. Cannot be undone.", onAccept: () => action(`/api/markets/${market.id}/resolve`, { outcome: "NO" }) })}>Resolve NO</button>
        </>
      )}
      <button className={dangerBtn} onClick={() => setConfirm({ title: "Cancel market?", body: "Cancels the market and refunds every holder. Cannot be undone.", onAccept: () => action(`/api/markets/${market.id}/cancel`), danger: true })}>Cancel</button>
    </div>
  );
}
