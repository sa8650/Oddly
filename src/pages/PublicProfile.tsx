import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { dateTime } from "../lib/format";
import { EmptyState, Notice, Panel, Spinner } from "../lib/ui";

interface Profile {
  publicId: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: number;
  isPublic: boolean;
  stats?: { trades: number; comments: number };
  positions?: { outcome: string; shares: number; slug: string; question: string; status: string }[];
  showPositions?: boolean;
}

export function PublicProfile() {
  const { publicId = "" } = useParams();
  const { data, error, loading } = useAsync(
    () => api<{ profile: Profile; private?: boolean }>(`/api/users/${encodeURIComponent(publicId)}`, { method: "GET" }),
    [publicId]
  );

  if (loading && !data) return <Spinner />;
  if (error || !data) {
    return (
      <EmptyState
        title="User not found"
        body="No public profile exists for that User ID, or the account is unavailable."
        action={<Link to="/" className="btn btn-outline">Go to markets</Link>}
      />
    );
  }

  const p = data.profile;
  const name = p.displayName ?? p.username ?? `User ${p.publicId}`;
  return (
    <div className="flex flex-col gap-3 max-w-3xl">
      <Panel>
        <div className="flex items-start gap-3">
          {p.avatarUrl ? (
            <img src={p.avatarUrl} alt="" className="h-12 w-12 rounded-xs object-cover border border-border shrink-0" />
          ) : (
            <div className="h-12 w-12 rounded-xs border border-border bg-hover flex items-center justify-center text-lg font-semibold text-ink-2 shrink-0" aria-hidden>
              {name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">{name}</h1>
            <div className="text-sm text-ink-3 tabular">
              {p.username ? `@${p.username} · ` : ""}User ID {p.publicId} · Member since {dateTime(p.createdAt)}
            </div>
          </div>
        </div>
      </Panel>

      {data.private && <Notice>This profile is private.</Notice>}

      {!data.private && p.stats && (
        <div className="grid grid-cols-2 gap-px bg-border border border-border rounded-sm overflow-hidden">
          <div className="bg-surface p-3">
            <div className="text-xs text-ink-2">Trades</div>
            <div className="text-lg font-semibold tabular mt-0.5">{p.stats.trades}</div>
          </div>
          <div className="bg-surface p-3">
            <div className="text-xs text-ink-2">Comments</div>
            <div className="text-lg font-semibold tabular mt-0.5">{p.stats.comments}</div>
          </div>
        </div>
      )}

      {!data.private && (
        <Panel title="Open positions">
          {p.showPositions === false ? (
            <p className="text-base text-ink-2">This user has chosen not to show positions.</p>
          ) : (p.positions?.length ?? 0) === 0 ? (
            <p className="text-base text-ink-2">No open positions.</p>
          ) : (
            <div className="overflow-x-auto -mx-3 -my-1">
              <table>
                <thead>
                  <tr><th>Market</th><th>Outcome</th><th className="text-right">Shares</th></tr>
                </thead>
                <tbody className="tabular">
                  {p.positions!.map((pos, i) => (
                    <tr key={`${pos.slug}-${pos.outcome}-${i}`}>
                      <td className="min-w-[180px]"><Link to={`/markets/${pos.slug}`} className="hover:underline">{pos.question}</Link></td>
                      <td className={pos.outcome === "YES" ? "text-yes" : "text-no"}>{pos.outcome}</td>
                      <td className="text-right">{pos.shares}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
