import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PageEnvelope } from "../../lib/api";
import { Badge, Button, Card, Input, Modal, Spinner } from "../../components/ui";
import { classNames, fmtCredits, fmtDate, fmtTime } from "../../lib/utils";
import { Search, ChevronLeft, ChevronRight, Shield, ShieldOff, Ban, ArrowRight } from "lucide-react";

export function UsersTab() {
  const [envelope, setEnvelope] = useState<PageEnvelope<any> | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<any | null>(null);
  const [detail, setDetail] = useState<any | null>(null);

  const load = () => {
    setLoading(true);
    api.get<PageEnvelope<any>>("/api/admin/users", { q: q || undefined, status: status || undefined, page, pageSize: 20 })
      .then(setEnvelope).catch(() => setEnvelope(null)).finally(() => setLoading(false));
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [q, status, page]);

  const openUser = async (u: any) => {
    setSelected(u);
    setDetail(null);
    const d = await api.get<any>(`/api/admin/users/${u.user_id}`).catch(() => null);
    setDetail(d);
  };

  const action = async (path: string, body?: any) => {
    await api.post(path, body).catch((e) => { window.alert(e?.message || "Action failed"); });
    setSelected(null); setDetail(null);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search by id, email, username, name…" className="pl-9" />
        </div>
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="h-11 rounded-xl border border-border bg-bg-inset px-3 text-sm">
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="deleted">Deleted</option>
        </select>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Spinner /></div>
      ) : !envelope || envelope.items.length === 0 ? (
        <Card className="p-10 text-center text-sm text-muted-foreground">No users found.</Card>
      ) : (
        <>
          <Card className="divide-y divide-border overflow-hidden">
            {envelope.items.map((u) => (
              <button key={u.user_id} onClick={() => openUser(u)} className="flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-muted/30">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-violet-500/20 text-sm font-bold text-violet-300">
                  {(u.display_name || u.username || "U")[0].toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{u.display_name || `@${u.username || "?"}`}</div>
                  <div className="truncate text-[11px] text-muted-foreground">{u.email} · {u.user_id}</div>
                </div>
                <div className="hidden text-right text-xs sm:block">
                  <div className="font-mono-nums text-emerald-400">{fmtCredits(u.balance ?? 0)}</div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">balance</div>
                </div>
                <Badge tone={u.status === "active" ? "success" : u.status === "suspended" ? "warning" : "danger"}>{u.status}</Badge>
                <ChevronRight size={16} className="hidden text-muted-foreground sm:block" />
              </button>
            ))}
          </Card>
          <Pagination envelope={envelope} page={page} onChange={setPage} />
        </>
      )}

      <Modal open={!!selected} onClose={() => { setSelected(null); setDetail(null); }} title={selected ? (selected.display_name || `@${selected.username}`) : undefined} wide>
        {selected && (
          <UserDetail
            user={selected}
            detail={detail}
            onAction={action}
            onClose={() => { setSelected(null); setDetail(null); }}
          />
        )}
      </Modal>
    </div>
  );
}

function Pagination({ envelope, page, onChange }: { envelope: PageEnvelope<any>; page: number; onChange: (p: number) => void }) {
  if (envelope.totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-center gap-2">
      <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft size={16} /> Prev</Button>
      <span className="text-sm text-muted-foreground">Page {envelope.page} of {envelope.totalPages}</span>
      <Button variant="secondary" size="sm" disabled={page >= envelope.totalPages} onClick={() => onChange(page + 1)}>Next <ChevronRight size={16} /></Button>
    </div>
  );
}

function UserDetail({ user, detail, onAction, onClose }: { user: any; detail: any | null; onAction: (path: string, body?: any) => void; onClose: () => void }) {
  const [adjustment, setAdjustment] = useState("");
  const [reason, setReason] = useState("");
  const [restricted, setRestricted] = useState<boolean | null>(null);
  const isSelf = false; // admins cannot delete themselves — handled server-side
  void isSelf;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Row label="Email" value={<span className="truncate">{user.email}</span>} />
        <Row label="Status" value={<Badge tone={user.status === "active" ? "success" : "warning"}>{user.status}</Badge>} />
        <Row label="Username" value={<span>@{user.username || "—"}</span>} />
        <Row label="Joined" value={fmtTime(user.created_at, { relative: true })} />
        <Row label="Balance" value={<span className="font-mono-nums text-emerald-400">{fmtCredits(user.balance ?? 0)}</span>} />
        <Row label="Role" value={<span className="capitalize">{detail?.admin_role ?? "user"}</span>} />
      </div>

      {detail && (
        <>
          <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Recent activity</div>
          {detail.recentActivity && detail.recentActivity.length > 0 ? (
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              {detail.recentActivity.slice(0, 5).map((a: any) => (
                <li key={a.id} className="flex justify-between gap-2"><span className="capitalize">{a.type?.replace(/_/g, " ")}</span><span>{fmtTime(a.created_at, { relative: true })}</span></li>
              ))}
            </ul>
          ) : <div className="text-xs text-muted-foreground">No recent activity.</div>}

          <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Ledger (latest 20)</div>
          {detail.ledger && detail.ledger.length > 0 ? (
            <ul className="space-y-1.5 text-xs">
              {detail.ledger.slice(0, 6).map((l: any) => (
                <li key={l.txn_id || l.id} className="flex justify-between gap-2">
                  <span className="truncate text-muted-foreground">{l.description || l.type}</span>
                  <span className={classNames("font-mono-nums font-semibold", (l.amount ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400")}>{(l.amount ?? 0) >= 0 ? "+" : ""}{fmtCredits(l.amount)}</span>
                </li>
              ))}
            </ul>
          ) : <div className="text-xs text-muted-foreground">No ledger entries.</div>}
        </>
      )}

      <div className="border-t border-border pt-4">
        <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Credit adjustment</h4>
        <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Input placeholder="Amount (+/-)" value={adjustment} onChange={(e) => setAdjustment(e.target.value)} type="number" min="1" className="h-10" />
          <Input placeholder="Reason (≥5 chars)" value={reason} onChange={(e) => setReason(e.target.value)} className="h-10" />
          <Button size="sm" onClick={() => { if (!reason || reason.length < 5) return; onAction(`/api/admin/users/${user.user_id}/adjust`, { amount: Number(adjustment), reason }); }} disabled={!adjustment || !reason}>Apply</Button>
        </div>
      </div>

      <div className="border-t border-border pt-4">
        <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Account actions</h4>
        <div className="mt-2 flex flex-wrap gap-2">
          {user.status === "suspended" ? (
            <Button variant="secondary" size="sm" onClick={() => onAction(`/api/admin/users/${user.user_id}/unsuspend`)}><Shield size={14} /> Unsuspend</Button>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => onAction(`/api/admin/users/${user.user_id}/suspend`)}><Ban size={14} /> Suspend</Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => onAction(`/api/admin/users/${user.user_id}/trading-restriction`, { restricted: !detail?.trading_restricted })}>
            {detail?.trading_restricted ? <><ShieldOff size={14} /> Unrestrict trading</> : <><Shield size={14} /> Restrict trading</>}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onAction(`/api/admin/users/${user.user_id}/transfer-restriction`, { restricted: !detail?.transfers_restricted })}>
            {detail?.transfers_restricted ? <><ShieldOff size={14} /> Unrestrict transfers</> : <><Shield size={14} /> Restrict transfers</>}
          </Button>
          <Button variant="danger" size="sm" onClick={() => { if (window.confirm(`Delete @${user.username}? This is a soft delete and revokes sessions.`)) onAction(`/api/admin/users/${user.user_id}/delete`); }}>Delete account</Button>
        </div>
      </div>

      <div className="flex justify-end">
        <Button variant="secondary" onClick={onClose}>Close</Button>
      </div>
    </div>
  );

}

function Row({ label, value }: { label: string; value: any }) {
  return (
    <div className="rounded-xl border border-border bg-bg-subtle p-3">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm font-semibold">{value}</div>
    </div>
  );
}
