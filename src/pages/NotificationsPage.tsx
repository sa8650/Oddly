import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PageEnvelope } from "../lib/api";
import { Card, Spinner, EmptyState, PageHeader, Button } from "../components/ui";
import { classNames, fmtTime, titleCase } from "../lib/utils";
import { Bell, CheckCheck, Inbox } from "lucide-react";

export function NotificationsPage() {
  const [envelope, setEnvelope] = useState<PageEnvelope<any> | null>(null);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    api.get<any>("/api/notifications", { page: 1, pageSize: 50 }).then((d) => {
      setEnvelope(d);
      setUnread(d.unread || 0);
    }).catch(() => setEnvelope(null)).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const markAll = async () => {
    await api.post("/api/notifications/read-all").catch(() => {});
    load();
  };
  const markOne = async (id: string) => {
    await api.post(`/api/notifications/${id}/read`).catch(() => {});
    load();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity"
        subtitle={unread > 0 ? `${unread} unread notification${unread === 1 ? "" : "s"}` : "All caught up."}
        actions={unread > 0 ? <Button variant="secondary" size="sm" onClick={markAll}><CheckCheck size={14} /> Mark all read</Button> : undefined}
      />

      {loading ? (
        <div className="flex justify-center py-24"><Spinner /></div>
      ) : !envelope || envelope.items.length === 0 ? (
        <EmptyState icon={<Inbox size={24} />} title="No notifications yet" description="Order fills, market resolutions, and replies will land here." />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {envelope.items.map((n) => (
            <button key={n.id} onClick={() => !n.read && markOne(n.id)} className={classNames("flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-muted/30", !n.read && "bg-violet-500/5")}>
              <div className={classNames("mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", !n.read ? "bg-violet-500/20 text-violet-300" : "bg-muted text-muted-foreground")}>
                <Bell size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <div className="truncate text-sm font-bold">{n.title}</div>
                  <div className="shrink-0 text-[11px] text-muted-foreground">{fmtTime(n.created_at, { relative: true })}</div>
                </div>
                {n.body && <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">{n.body}</div>}
                <div className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground/70">{titleCase(n.type)}</div>
              </div>
              {!n.read && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-violet-400" />}
            </button>
          ))}
        </Card>
      )}
    </div>
  );
}
