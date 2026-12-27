import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Card, Spinner, Badge } from "../../components/ui";
import { classNames, fmtCredits } from "../../lib/utils";
import { Wallet, TrendingUp, ShieldCheck, Gift } from "lucide-react";

export function CreditsTab() {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<any>("/api/admin/credits").then(setData).catch(() => {}).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex justify-center py-16"><Spinner /></div>;
  if (!data) return <Card className="p-6 text-sm text-rose-300">Failed to load credits summary.</Card>;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<Wallet size={16} />} label="Outstanding" value={fmtCredits(data.outstanding)} accent="text-emerald-400" />
        <Stat icon={<TrendingUp size={16} />} label="Total earned" value={fmtCredits(data.totalEarned)} accent="text-violet-300" />
        <Stat icon={<ShieldCheck size={16} />} label="Signup rewards" value={`${fmtCredits(data.signupReward.credits)} · ${data.signupReward.count}`} accent="text-amber-300" />
        <Stat icon={<Gift size={16} />} label="Promotional" value={`${fmtCredits(data.promotional.credits)} · ${data.promotional.count}`} accent="text-fuchsia-300" />
      </div>

      <Card className="p-5">
        <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Adjustments</h3>
        <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
          <div>
            <div className="font-mono-nums text-2xl font-bold text-amber-300">{fmtCredits(data.adminAdjustments.credits)}</div>
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground">adjustments applied</div>
          </div>
          <div>
            <div className="font-mono-nums text-2xl font-bold text-amber-300">{data.adminAdjustments.count}</div>
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground">adjustments</div>
          </div>
          <div>
            <div className="font-mono-nums text-2xl font-bold text-emerald-400">{fmtCredits(data.promotional.claimsCredits)}</div>
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{data.promotional.claims} campaign claims</div>
          </div>
        </div>
      </Card>

      <Card className="p-5 text-sm text-muted-foreground">
        <div className="flex items-center gap-2 text-emerald-400"><Badge tone="success">Integrity</Badge> Balance is clamped ≥ 0 at the database level (CHECK constraint), every movement is ledger-logged with idempotency and balance snapshots, and each trade is one atomic D1 batch.</div>
      </Card>
    </div>
  );
}

function Stat({ icon, label, value, accent }: { icon: any; label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
        <span className="text-muted-foreground">{icon}</span>
      </div>
      <div className={classNames("mt-1.5 font-mono-nums text-xl font-bold", accent)}>{value}</div>
    </div>
  );
}
