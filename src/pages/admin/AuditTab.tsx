import { useEffect, useState } from "react";
import { api, type PageEnvelope } from "../../lib/api";
import { Button, Card, Spinner } from "../../components/ui";
import { fmtTime } from "../../lib/utils";
import { ChevronLeft, ChevronRight, ScrollText } from "lucide-react";

export function AuditTab() {
  const [envelope, setEnvelope] = useState<PageEnvelope<any> | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.get<PageEnvelope<any>>("/api/admin/audit", { page, pageSize: 25 })
      .then(setEnvelope).catch(() => setEnvelope(null)).finally(() => setLoading(false));
  }, [page]);

  if (loading) return <div className="flex justify-center py-16"><Spinner /></div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-muted-foreground"><ScrollText size={16} /> Audit log</h3>
        <span className="text-xs text-muted-foreground">{envelope?.total ?? 0} entries</span>
      </div>

      {!envelope || envelope.items.length === 0 ? (
        <Card className="p-10 text-center text-sm text-muted-foreground">No audit entries yet.</Card>
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {envelope.items.map((a) => (
            <div key={a.id} className="flex flex-wrap items-start gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-bold">{a.action.replace(/_/g, " ")}</span>
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{a.target_type} {a.target_id ? `· ${a.target_id}` : ""}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  by @{a.admin_username ?? "unknown"} · {fmtTime(a.created_at, { relative: true })}
                </div>
                {a.reason && <div className="mt-1 text-xs text-muted-foreground">Reason: {a.reason}</div>}
                {a.prev_value !== null && a.prev_value !== undefined && (
                  <div className="mt-1 text-[11px] text-muted-foreground">prev: {fmtVal(a.prev_value)} → new: {fmtVal(a.new_value)}</div>
                )}
              </div>
            </div>
          ))}
        </Card>
      )}

      {envelope && envelope.totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={16} /> Prev</Button>
          <span className="text-sm text-muted-foreground">Page {envelope.page} of {envelope.totalPages}</span>
          <Button variant="secondary" size="sm" disabled={page >= envelope.totalPages} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight size={16} /></Button>
        </div>
      )}
    </div>
  );
}

function fmtVal(v: any): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
