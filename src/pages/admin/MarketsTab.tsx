import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import type { MarketSlim } from "../../lib/types";
import { Badge, Button, Card, Input, Spinner } from "../../components/ui";
import { classNames, fmtCredits, fmtPct, fmtTime } from "../../lib/utils";
import { statusBadge } from "../../components/MarketCard";
import { Plus } from "lucide-react";
import { CreateMarketModal } from "./CreateMarketModal";

export function MarketsTab() {
  const [items, setItems] = useState<MarketSlim[]>([]);
  const [status, setStatus] = useState("pending_approval");
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const load = () => {
    setLoading(true);
    api.get<{ items: MarketSlim[] }>("/api/admin/markets", { status: status || undefined })
      .then((d) => setItems(d.items || [])).catch(() => setItems([])).finally(() => setLoading(false));
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [status]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-11 rounded-xl border border-border bg-bg-inset px-3 text-sm">
          <option value="">All statuses</option>
          <option value="draft">Draft</option>
          <option value="pending_approval">Pending approval</option>
          <option value="open">Open</option>
          <option value="paused">Paused</option>
          <option value="closed">Closed</option>
          <option value="resolved">Resolved</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <Button onClick={() => setShowCreate(true)}><Plus size={15} /> New market</Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Spinner /></div>
      ) : items.length === 0 ? (
        <Card className="p-10 text-center text-sm text-muted-foreground">No markets match this filter.</Card>
      ) : (
        <>
          <Card className="divide-y divide-border overflow-hidden">
            {items.map((m) => {
              const s = statusBadge(m.status);
              return (
                <Link key={m.id} to={`/markets/${m.id}`} className="flex flex-wrap items-center gap-3 p-4 transition-colors hover:bg-muted/30">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold">{m.question}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">{m.category?.name} · {fmtTime(m.createdAt, { relative: true })}</div>
                  </div>
                  <div className="hidden text-right sm:block">
                    <div className="font-mono-nums text-sm font-semibold">{fmtPct(m.yesPriceBps)} YES</div>
                    <div className="text-[11px] text-muted-foreground">{fmtCredits(m.volumeTotal)} vol</div>
                  </div>
                  <Badge tone={s.tone as any}>{s.label}</Badge>
                </Link>
              );
            })}
          </Card>
        </>
      )}

      <CreateMarketModal open={showCreate} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />
    </div>
  );
}
