import { useEffect, useMemo, useState } from "react";
import { api, type PageEnvelope } from "../lib/api";
import type { MarketSlim } from "../lib/types";
import { MarketCard } from "../components/MarketCard";
import { Input, Select, Spinner, EmptyState, PageHeader, Badge } from "../components/ui";
import { Search, TrendingUp, Clock, MessageSquare, Sparkles } from "lucide-react";

const SORTS = [
  { id: "trending", label: "Trending" },
  { id: "volume", label: "Volume" },
  { id: "newest", label: "Newest" },
  { id: "closing", label: "Closing soon" },
  { id: "comments", label: "Most commented" },
  { id: "change", label: "Biggest move" },
];
const STATUSES = [
  { id: "open", label: "Open" },
  { id: "closed", label: "Closed" },
  { id: "resolved", label: "Resolved" },
  { id: "cancelled", label: "Cancelled" },
  { id: "all", label: "All" },
];

export function HomePage() {
  const [markets, setMarkets] = useState<MarketSlim[]>([]);
  const [categories, setCategories] = useState<{ slug: string; name: string; color: string }[]>([]);
  const [status, setStatus] = useState("open");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState("trending");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ items: any[] }>("/api/markets/categories").then((d) => setCategories(d.items)).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    setErr(null);
    api.get<PageEnvelope<MarketSlim>>("/api/markets", { status, category, sort, q: q || undefined, page, pageSize: 18 })
      .then((d) => {
        setMarkets(d.items);
        setTotal(d.total);
        setTotalPages(d.totalPages || 1);
      })
      .catch((e) => setErr(e?.message || "Failed to load markets"))
      .finally(() => setLoading(false));
  }, [status, category, sort, q, page]);

  const heading = useMemo(() => status === "all" ? "All markets" : `${status} markets`, [status]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Prediction Markets"
        subtitle={<span className="flex items-center gap-2"><Sparkles size={14} className="text-violet-300" />Virtual-credit markets. No real money, no payouts — just probabilities.</span>}
        actions={<Badge tone="brand">{total.toLocaleString()} markets</Badge>}
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {STATUSES.map((s) => (
          <button
            key={s.id}
            onClick={() => { setStatus(s.id); setPage(1); }}
            className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-all ${status === s.id ? "border-violet-500/60 bg-violet-500/15 text-violet-200" : "border-border bg-bg-subtle text-muted-foreground hover:text-foreground"}`}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-bg-subtle p-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search markets…" className="pl-9" />
        </div>
        <div className="flex gap-2">
          <Select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} className="sm:w-44">
            <option value="all">All categories</option>
            {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </Select>
          <Select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} className="sm:w-44">
            {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </Select>
        </div>
      </div>

      {err && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">{err}</div>}

      {loading ? (
        <div className="flex justify-center py-24"><Spinner /></div>
      ) : markets.length === 0 ? (
        <EmptyState
          icon={<TrendingUp size={24} />}
          title={`No ${heading} found`}
          description="Try a different filter or search — new markets open regularly."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {markets.map((m) => <MarketCard key={m.id} market={m} />)}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-2">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-xl border border-border px-4 py-2 text-sm font-semibold disabled:opacity-40">Prev</button>
              <span className="text-sm text-muted-foreground">Page {page} / {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-xl border border-border px-4 py-2 text-sm font-semibold disabled:opacity-40">Next</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
