import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { timeAgo } from "../lib/format";
import { Button, EmptyState, Notice, Spinner } from "../lib/ui";
import { useState } from "react";

export function Notifications() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, error, loading, reload } = useAsync(
    () => api<{ notifications: any[]; unread: number }>(`/api/notifications${unreadOnly ? "?unread=1" : ""}`, { method: "GET" }),
    [unreadOnly]
  );
  const markAll = async () => {
    await api("/api/notifications/read", { body: { all: true } });
    reload();
  };
  return (
    <div className="flex flex-col gap-3 max-w-3xl">
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-semibold">Notifications</h1>
        {data && data.unread > 0 && <span className="text-xs text-ink-2 tabular">{data.unread} unread</span>}
        <div className="ml-auto flex gap-2">
          <button className={`btn h-7 px-2 text-sm ${!unreadOnly ? "btn-outline text-ink" : "btn-ghost"}`} onClick={() => setUnreadOnly(false)} aria-pressed={!unreadOnly}>All</button>
          <button className={`btn h-7 px-2 text-sm ${unreadOnly ? "btn-outline text-ink" : "btn-ghost"}`} onClick={() => setUnreadOnly(true)} aria-pressed={unreadOnly}>Unread</button>
          <Button variant="outline" size="sm" onClick={markAll} disabled={!data || data.unread === 0}>Mark all read</Button>
        </div>
      </div>
      {loading && !data && <Spinner />}
      {error && <Notice tone="error">{error}</Notice>}
      {data && data.notifications.length === 0 && <EmptyState title="No notifications" body="Order fills, resolutions, and account security notices appear here." />}
      <div className="panel divide-y divide-border">
        {data?.notifications.map((n) => (
          <div key={n.id} className="p-3 flex gap-3">
            <span className={`mt-1.5 h-1.5 w-1.5 rounded-full shrink-0 ${n.read_at ? "bg-transparent" : "bg-accent"}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className={n.read_at ? "text-ink-2" : "text-ink font-medium"}>{n.title}</span>
                <span className="text-xs text-ink-3 ml-auto whitespace-nowrap">{timeAgo(n.created_at)}</span>
              </div>
              <p className="text-base text-ink-2 mt-0.5">{n.body}</p>
              {n.link && <Link to={n.link} className="text-base text-accent hover:underline">Open</Link>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
