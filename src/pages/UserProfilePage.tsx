import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { api } from "../lib/api";
import { Badge, Card, Spinner, EmptyState } from "../components/ui";
import { fmtCredits, fmtDate } from "../lib/utils";
import { Globe, MapPin, Trophy, TrendingUp, ShieldCheck, User } from "lucide-react";

export function UserProfilePage() {
  const { user_id, username } = useParams<{ user_id?: string; username?: string }>();
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const path = username ? `/api/users/username/${username}` : `/api/users/${user_id}`;
    api.get<any>(path).then(setData).catch((e) => setErr(e?.message || "Could not load profile")).finally(() => setLoading(false));
  }, [user_id, username]);

  if (loading) return <div className="flex justify-center py-24"><Spinner /></div>;
  if (err) return <EmptyState icon={<User size={24} />} title="Profile unavailable" description={err} action={<Link to="/" className="text-sm text-violet-300 underline underline-offset-4">Browse markets</Link>} />;
  if (!data) return null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Card className="overflow-hidden">
        {data.banner_url && (
          <div className="h-32 bg-cover bg-center" style={{ backgroundImage: `url(${data.banner_url})` }} />
        )}
        <div className="flex items-end gap-4 p-6">
          <div className="-mt-14 flex h-24 w-24 shrink-0 items-center justify-center rounded-3xl border-4 border-card bg-gradient-to-br from-violet-600 to-fuchsia-600 text-4xl font-bold text-white shadow-xl shadow-violet-900/40">
            {(data.display_name || data.username || "U")[0].toUpperCase()}
          </div>
          <div className="min-w-0 flex-1 pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-extrabold tracking-tight">{data.display_name || "—"}</h1>
              {data.email_verified && <Badge tone="success"><ShieldCheck size={11} /> Verified</Badge>}
            </div>
            <div className="text-sm text-muted-foreground">@{data.username}</div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {data.location && <span className="flex items-center gap-1"><MapPin size={12} /> {data.location}</span>}
              <span>Joined {fmtDate(data.joined_at)}</span>
            </div>
          </div>
        </div>
        {data.bio && <div className="px-6 pb-5 text-sm leading-relaxed text-foreground/90">{data.bio}</div>}
        {data.website && <a href={data.website} target="_blank" rel="noreferrer" className="mx-6 mb-5 flex items-center gap-1.5 text-sm text-violet-300 underline underline-offset-4 hover:text-violet-200"><Globe size={15} /> {data.website}</a>}
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<Trophy size={16} />} label="Markets" value={data.stats?.markets_participated ?? 0} />
        <Stat icon={<TrendingUp size={16} />} label="Resolved" value={data.stats?.resolved_positions ?? 0} />
        <Stat icon={<Trophy size={16} />} label="Open" value={data.stats?.open_positions ?? 0} />
        <Stat icon={<TrendingUp size={16} />} label="Realized" value={`${fmtCredits(data.stats?.realized_credits ?? 0)}`} />
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: any; label: string; value: any }) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{icon} {label}</div>
      <div className="mt-2 font-mono-nums text-2xl font-bold">{value}</div>
    </Card>
  );
}
