import { Link, useSearchParams } from "react-router-dom";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { closesIn, volume, shortDate, STATUS_LABEL } from "../lib/format";
import { EmptyState, Spinner, Tabs, Notice, StatusBadge } from "../lib/ui";

export interface MarketRow {
  id: string;
  slug: string;
  question: string;
  status: string;
  category: { slug: string; name: string } | null;
  closesAt: number;
  yesPrice: number | null;
  noPrice: number | null;
  change24h: number | null;
  volumeUnits: number;
  commentCount: number;
  imageUrl: string | null;
  outcome: string | null;
  resolvedAt: number | null;
}

interface Category {
  id: number;
  slug: string;
  name: string;
  publish_restricted: number;
}

const TABS = [
  { id: "trending", label: "Trending" },
  { id: "latest", label: "New" },
  { id: "closing", label: "Closing soon" },
  { id: "discussed", label: "Most discussed" },
  { id: "updated", label: "Recently updated" },
] as const;

export function Markets() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "trending";
  const category = params.get("category") ?? "";
  const state = params.get("state") ?? "open";
  const qParam = params.get("q") ?? "";
  const [q, setQ] = useState(qParam);
  useEffect(() => setQ(qParam), [qParam]);

  const cats = useAsync(() => api<{ categories: Category[] }>("/api/categories", { method: "GET" }), []);
  const list = useAsync(() => {
    const sp = new URLSearchParams({ tab, state });
    if (category) sp.set("category", category);
    if (qParam) sp.set("q", qParam);
    return api<{ markets: MarketRow[]; total: number }>(`/api/markets?${sp.toString()}`, { method: "GET" });
  }, [tab, category, state, qParam]);

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <form
          role="search"
          className="flex-1 min-w-[200px] max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            update({ q: q.trim() });
          }}
        >
          <label className="sr-only" htmlFor="market-search">Search markets</label>
          <input id="market-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search markets" className="w-full" />
        </form>
        <div className="flex items-center gap-1" role="group" aria-label="Market state">
          {[
            { id: "open", label: "Open" },
            { id: "resolved", label: "Resolved" },
            { id: "all", label: "All" },
          ].map((s) => (
            <button
              key={s.id}
              onClick={() => update({ state: s.id === "open" ? "" : s.id })}
              aria-pressed={state === s.id}
              className={`btn h-8 ${state === s.id ? "btn-outline text-ink" : "btn-ghost"}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <Tabs value={tab as (typeof TABS)[number]["id"]} onChange={(v) => update({ tab: v === "trending" ? "" : v })} items={[...TABS]} label="Sort markets" />

      <div className="flex gap-1 overflow-x-auto no-scrollbar" role="group" aria-label="Category">
        <button onClick={() => update({ category: "" })} aria-pressed={!category} className={`btn h-7 px-2 text-sm whitespace-nowrap ${!category ? "btn-outline text-ink" : "btn-ghost"}`}>
          All
        </button>
        {(cats.data?.categories ?? []).map((c) => (
          <button
            key={c.slug}
            onClick={() => update({ category: c.slug })}
            aria-pressed={category === c.slug}
            className={`btn h-7 px-2 text-sm whitespace-nowrap ${category === c.slug ? "btn-outline text-ink" : "btn-ghost"}`}
          >
            {c.name}
          </button>
        ))}
      </div>

      {list.loading && !list.data && <Spinner />}
      {list.error && <Notice tone="error">{list.error}</Notice>}
      {list.data && list.data.markets.length === 0 && (
        <EmptyState title="No markets match these filters" body="Try another category, state, or search term." />
      )}
      {list.data && list.data.markets.length > 0 && <MarketTable rows={list.data.markets} />}
    </div>
  );
}

export function MarketTable({ rows }: { rows: MarketRow[] }) {
  return (
    <div className="panel overflow-x-auto">
      <table>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col" className="text-right w-24">Chance</th>
            <th scope="col" className="text-right w-28 hidden sm:table-cell">Buy YES / NO</th>
            <th scope="col" className="text-right w-28 hidden md:table-cell">Volume (Credits)</th>
            <th scope="col" className="text-right w-28 hidden lg:table-cell">Closes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id} className="hover:bg-hover">
              <td className="min-w-0">
                <Link to={`/markets/${m.slug}`} className="block text-ink hover:underline underline-offset-2 font-medium">
                  {m.question}
                </Link>
                <div className="flex items-center gap-2 mt-0.5 text-xs text-ink-3">
                  {m.category && <span>{m.category.name}</span>}
                  {m.status !== "OPEN" && <StatusBadge status={m.status} />}
                  {m.status === "RESOLVED" && m.outcome && <span className="text-ink-2">Resolved {m.outcome}</span>}
                  {m.status === "OPEN" && <span className="sm:hidden">{closesIn(m.closesAt)}</span>}
                  {m.commentCount > 0 && <span>{m.commentCount} comments</span>}
                </div>
              </td>
              <td className="text-right tabular">
                <span className="text-lg font-semibold text-yes">{m.yesPrice !== null ? `${m.yesPrice}%` : "—"}</span>
                {m.change24h !== null && m.change24h !== 0 && (
                  <div className={`text-xs ${m.change24h > 0 ? "text-yes" : "text-no"}`}>
                    {m.change24h > 0 ? "+" : ""}
                    {m.change24h}
                  </div>
                )}
              </td>
              <td className="text-right hidden sm:table-cell">
                <div className="flex gap-1 justify-end">
                  <Link to={`/markets/${m.slug}`} className="btn btn-yes h-7 px-2 text-sm">Yes {m.yesPrice ?? "—"}¢</Link>
                  <Link to={`/markets/${m.slug}`} className="btn btn-no h-7 px-2 text-sm">No {m.noPrice ?? "—"}¢</Link>
                </div>
              </td>
              <td className="text-right tabular text-ink-2 hidden md:table-cell">{volume(m.volumeUnits / 100)}</td>
              <td className="text-right tabular text-ink-2 hidden lg:table-cell">{m.status === "OPEN" ? closesIn(m.closesAt) : shortDate(m.closesAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const STATUS_TEXT = STATUS_LABEL;
