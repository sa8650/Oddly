import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import type { AdminDashboard } from "../../lib/types";
import { Badge, Card, Spinner, StatCard } from "../../components/ui";
import { classNames, fmtCredits, fmtTime } from "../../lib/utils";
import { Users, BarChart3, Wallet, Activity, Clock, ShieldCheck } from "lucide-react";

export function OverviewTab() {
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<AdminDashboard>("/api/admin/dashboard").then(setDashboard).catch(() => {}).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex justify-center py-16"><Spinner /></div>;
  if (!dashboard) return <Card className="p-6 text-sm text-rose-300">Failed to load dashboard.</Card>;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Users" value={<span className="text-violet-300">{dashboard.users.total}</span>} sub={`${dashboard.users.verified} verified`} icon={<Users size={16} />} />
        <StatCard label="Markets" value={<span className="text-brand">{dashboard.markets.total}</span>} sub={`${dashboard.markets.open} open`} icon={<BarChart3 size={16} />} />
        <StatCard label="Open markets" value={<span className="text-emerald-400">{dashboard.markets.open}</span>} sub={`${dashboard.markets.pendingApproval} pending`} />
        <StatCard label="Volume" value={<span className="text-amber-300">{fmtCredits(dashboard.volume.total)}</span>} sub="lifetime" icon={<Wallet size={16} />} />
        <StatCard label="Credits outstanding" value={<span className="text-emerald-400">{fmtCredits(dashboard.credits.outstanding)}</span>} sub={`${fmtCredits(dashboard.credits.promotionalDistributed)} promo`} />
        <StatCard label="Open orders" value={<span className="text-violet-300">{dashboard.community.openOrders}</span>} sub={`${dashboard.community.pendingReports} reports pending`} />
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <Card className="p-5">
          <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">User status</h3>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <MiniStat label="Active" value={dashboard.users.active} color="text-emerald-400" />
            <MiniStat label="Verified" value={dashboard.users.verified} color="text-violet-300" />
            <MiniStat label="Suspended" value={dashboard.users.suspended} color="text-amber-400" />
            <MiniStat label="Deleted" value={dashboard.users.deleted} color="text-rose-400" />
          </div>
        </Card>
        <Card className="p-5">
          <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Market status</h3>
          <div className="mt-3 grid grid-cols-3 gap-3">
            <MiniStat label="Open" value={dashboard.markets.open} color="text-emerald-400" />
            <MiniStat label="Closed" value={dashboard.markets.closed} color="text-amber-400" />
            <MiniStat label="Resolved" value={dashboard.markets.resolved} color="text-violet-300" />
            <MiniStat label="Pending" value={dashboard.markets.pendingApproval} color="text-amber-400" />
            <MiniStat label="Cancelled" value={dashboard.markets.cancelled} color="text-rose-400" />
            <MiniStat label="Total" value={dashboard.markets.total} color="text-foreground" />
          </div>
        </Card>
      </div>

      <Card className="p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Recently joined</h3>
          <Badge tone="brand"><ShieldCheck size={11} /> live</Badge>
        </div>
        <div className="mt-3 divide-y divide-border">
          {dashboard.recentUsers.length === 0 && <div className="py-4 text-center text-sm text-muted-foreground">No users yet</div>}
          {dashboard.recentUsers.map((u) => (
            <div key={u.user_id} className="flex items-center justify-between py-2.5 text-sm">
              <div className="min-w-0">
                <div className="truncate font-semibold">{u.email}</div>
                <div className="text-[11px] text-muted-foreground">id · {u.user_id}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><Clock size={11} /> {fmtTime(u.created_at, { relative: true })}</div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function MiniStat({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <div className="rounded-xl border border-border bg-bg-subtle p-3 text-center">
      <div className={classNames("font-mono-nums text-xl font-bold", color)}>{value}</div>
      <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
    </div>
  );
}
