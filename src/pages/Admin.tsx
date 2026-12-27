import { Link, NavLink, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { useRef, useState } from "react";
import { api, ApiError, newKey } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { useAuth } from "../lib/auth";
import { credits, dateTime, shortDate, signedCredits, closesIn, shares as fmtShares } from "../lib/format";
import { Button, EmptyState, Field, Notice, Panel, Spinner, StatusBadge } from "../lib/ui";

const SECTIONS = [
  { to: "", label: "Dashboard" },
  { to: "markets", label: "Markets" },
  { to: "users", label: "Users" },
  { to: "moderation", label: "Moderation" },
  { to: "disputes", label: "Disputes" },
  { to: "payments", label: "Payments" },
  { to: "settings", label: "Settings" },
  { to: "categories", label: "Categories" },
  { to: "admins", label: "Admins" },
  { to: "audit", label: "Audit log" },
];

export function Admin() {
  const { me } = useAuth();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="text-xl font-semibold">Administration</h1>
        <span className="text-xs text-ink-3">Signed in as {me?.adminRole}</span>
      </div>
      <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto no-scrollbar border-b border-border">
        {SECTIONS.map((s) => (
          <NavLink
            key={s.to}
            end={s.to === ""}
            to={s.to ? `/admin/${s.to}` : "/admin"}
            className={({ isActive }) => `h-9 px-3 inline-flex items-center text-md whitespace-nowrap border-b-2 -mb-px ${isActive ? "border-ink text-ink font-semibold" : "border-transparent text-ink-2 hover:text-ink"}`}
          >
            {s.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Dashboard />} />
        <Route path="markets" element={<AdminMarkets />} />
        <Route path="users" element={<AdminUsers />} />
        <Route path="users/:id" element={<AdminUserDetail />} />
        <Route path="moderation" element={<Moderation />} />
        <Route path="disputes" element={<Disputes />} />
        <Route path="payments" element={<AdminPayments />} />
        <Route path="settings" element={<AdminSettings />} />
        <Route path="categories" element={<AdminCategories />} />
        <Route path="admins" element={<AdminAdmins />} />
        <Route path="audit" element={<AuditLog />} />
        <Route path="*" element={<EmptyState title="Section not found" />} />
      </Routes>
    </div>
  );
}

function ActionError({ e }: { e: unknown }) {
  return <Notice tone="error">{e instanceof ApiError ? e.message : "Action failed."}</Notice>;
}

function Dashboard() {
  const { data, error, loading } = useAsync(() => api<{ dashboard: any }>("/api/admin/dashboard", { method: "GET" }), []);
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  const d = data!.dashboard;
  const cards: [string, string][] = [
    ["Accounts", fmtShares(d.accounts)],
    ["Verified", fmtShares(d.verifiedUsers)],
    ["Suspended", fmtShares(d.suspendedUsers)],
    ["Open markets", fmtShares(d.activeMarkets)],
    ["Pending approval", fmtShares(d.pendingMarkets)],
    ["Resolved markets", fmtShares(d.resolvedMarkets)],
    ["Trades", fmtShares(d.trades)],
    ["Open orders", fmtShares(d.openOrders)],
    ["Traded volume (Credits)", credits(d.tradedVolumeUnits)],
    ["Available Credits", credits(d.availableUnits)],
    ["Reserved Credits", credits(d.reservedUnits)],
    ["Escrow Credits", credits(d.escrowUnits)],
    ["Pending reports", fmtShares(d.pendingReports)],
    ["Open disputes", fmtShares(d.openDisputes)],
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-border border border-border rounded-sm overflow-hidden">
        {cards.map(([l, v]) => (
          <div key={l} className="bg-surface p-3">
            <div className="text-xs text-ink-2">{l}</div>
            <div className="text-lg font-semibold tabular mt-0.5">{v}</div>
          </div>
        ))}
      </div>
      <Panel title="Pending actions">
        <div className="text-base flex flex-col gap-1">
          <span>{d.pendingAdminActions} items need review.</span>
          <span className="text-ink-2">Payments: {d.payments.enabled ? "enabled" : "locked by PAYMENT_OPERATIONS_ENABLED=false"}</span>
        </div>
      </Panel>
    </div>
  );
}

function AdminMarkets() {
  const [status, setStatus] = useState("");
  const list = useAsync(() => api<{ markets: any[] }>(`/api/admin/markets${status ? `?status=${status}` : ""}`, { method: "GET" }), [status]);
  const cats = useAsync(() => api<{ categories: any[] }>("/api/admin/categories", { method: "GET" }), []);
  const [showCreate, setShowCreate] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2 items-center flex-wrap">
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto" aria-label="Filter by status">
          <option value="">All statuses</option>
          {["DRAFT", "PENDING_APPROVAL", "OPEN", "PAUSED", "CLOSED", "PENDING_RESOLUTION", "RESOLVED", "CANCELLED"].map((s) => (
            <option key={s} value={s}>{s.replace(/_/g, " ").toLowerCase()}</option>
          ))}
        </select>
        <Button variant="primary" size="sm" className="ml-auto" onClick={() => setShowCreate(!showCreate)}>{showCreate ? "Close form" : "New market"}</Button>
      </div>
      {showCreate && <CreateMarket categories={cats.data?.categories ?? []} onDone={() => { setShowCreate(false); list.reload(); }} />}
      {list.loading && !list.data && <Spinner />}
      {list.error && <Notice tone="error">{list.error}</Notice>}
      {list.data?.markets.length === 0 && <EmptyState title="No markets" body="Create a market to start trading. Markets are created here, not seeded." />}
      {list.data?.markets.map((m) => <MarketAdminRow key={m.id} m={m} onChange={list.reload} />)}
    </div>
  );
}

function CreateMarket({ categories, onDone }: { categories: any[]; onDone: () => void }) {
  const [f, setF] = useState({ question: "", description: "", resolutionCriteria: "", resolutionSource: "", closesAt: "", categorySlug: "", submit: false, imageMediaId: "", bannerMediaId: "" });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const upload = async (kind: "market_image" | "market_banner", file: File | null) => {
    if (!file) return;
    setUploading(kind);
    setErr(null);
    try {
      const fd = new FormData();
      fd.set("kind", kind);
      fd.set("file", file);
      const r = await api<{ media: { id: string; url: string } }>("/api/media", { method: "POST", body: fd });
      setF((prev) => ({ ...prev, [kind === "market_image" ? "imageMediaId" : "bannerMediaId"]: r.media.id }));
    } catch (e) {
      setErr(e);
    } finally {
      setUploading(null);
    }
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/admin/markets", { body: { ...f, imageMediaId: f.imageMediaId || undefined, bannerMediaId: f.bannerMediaId || undefined, closesAt: new Date(f.closesAt).getTime() } });
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  return (
    <Panel title="New market">
      <div className="grid md:grid-cols-2 gap-3">
        <Field label="Question"><input value={f.question} onChange={(e) => set("question", e.target.value)} maxLength={240} /></Field>
        <Field label="Category">
          <select value={f.categorySlug} onChange={(e) => set("categorySlug", e.target.value)}>
            <option value="">Select a category</option>
            {categories.filter((c) => c.enabled).map((c) => <option key={c.slug} value={c.slug}>{c.name}{c.publish_restricted ? " (compliance review)" : ""}</option>)}
          </select>
        </Field>
        <Field label="Closing time" hint="Local time. Trading stops at this time.">
          <input type="datetime-local" value={f.closesAt} onChange={(e) => set("closesAt", e.target.value)} />
        </Field>
        <Field label="Resolution source"><input value={f.resolutionSource} onChange={(e) => set("resolutionSource", e.target.value)} maxLength={1000} /></Field>
        <div className="md:col-span-2"><Field label="Description"><textarea rows={2} className="!h-auto py-2" value={f.description} onChange={(e) => set("description", e.target.value)} /></Field></div>
        <div className="md:col-span-2"><Field label="Resolution criteria"><textarea rows={3} className="!h-auto py-2" value={f.resolutionCriteria} onChange={(e) => set("resolutionCriteria", e.target.value)} /></Field></div>
        <Field label={`Market image${f.imageMediaId ? " (uploaded)" : ""}`} hint={uploading === "market_image" ? "Uploading…" : "PNG, JPEG, or WebP, up to 4 MB. Shown on market cards and detail."}>
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading !== null} onChange={(e) => void upload("market_image", e.target.files?.[0] ?? null)} className="!h-auto py-1.5" />
        </Field>
        <Field label={`Market banner${f.bannerMediaId ? " (uploaded)" : ""}`} hint={uploading === "market_banner" ? "Uploading…" : "PNG, JPEG, or WebP, up to 6 MB."}>
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading !== null} onChange={(e) => void upload("market_banner", e.target.files?.[0] ?? null)} className="!h-auto py-1.5" />
        </Field>
      </div>
      <div className="flex gap-2 mt-3 items-center">
        <Button variant="outline" loading={busy} disabled={!f.question || !f.closesAt || !f.categorySlug || !f.resolutionCriteria || !f.resolutionSource} onClick={save}>Save draft</Button>
        <Button variant="primary" loading={busy} disabled={!f.question || !f.closesAt || !f.categorySlug || !f.resolutionCriteria || !f.resolutionSource} onClick={() => { set("submit", true); setTimeout(save, 0); }}>Save and submit for approval</Button>
      </div>
      <div className="mt-2">{err ? <ActionError e={err} /> : null}</div>
    </Panel>
  );
}

function MarketAdminRow({ m, onChange }: { m: any; onChange: () => void }) {
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState({ outcome: "YES", explanation: "", evidenceUrl: "" });
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const act = async (label: string, path: string, body: Record<string, unknown>) => {
    setBusy(label);
    setErr(null);
    try {
      await api(`/api/admin/markets/${m.id}/${path}`, { body });
      onChange();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  const transitions: Record<string, string[]> = {
    DRAFT: ["SUBMIT", "CANCEL"],
    PENDING_APPROVAL: ["APPROVE", "REJECT", "CANCEL"],
    OPEN: ["PAUSE", "CLOSE", "CANCEL"],
    PAUSED: ["UNPAUSE", "CLOSE", "CANCEL"],
    CLOSED: [],
    PENDING_RESOLUTION: [],
    RESOLVED: [],
    CANCELLED: [],
  };
  const [pendingCancel, setPendingCancel] = useState(false);
  const cancelReady = reason.trim().length >= 0;
  return (
    <Panel>
      <div className="flex flex-col gap-2">
        <div className="flex items-start gap-2 flex-wrap">
          <div className="min-w-0 flex-1">
            <Link to={`/markets/${m.slug}`} className="font-medium hover:underline">{m.question}</Link>
            <div className="text-xs text-ink-3 flex gap-2 flex-wrap mt-0.5 tabular">
              <StatusBadge status={m.status} />
              <span>{m.category?.name ?? "No category"}</span>
              <span>{m.status === "OPEN" ? closesIn(m.closesAt) : `Closes ${shortDate(m.closesAt)}`}</span>
              <span>{credits(m.volumeUnits)} Credits volume</span>
              <span>{m.tradeCount} trades</span>
              {m.bookVersion !== undefined && <span>book v{m.bookVersion}</span>}
            </div>
            {m.rejectedReason && <div className="text-xs text-no mt-0.5">Rejected: {m.rejectedReason}</div>}
          </div>
          <div className="flex gap-1 flex-wrap">
            {(transitions[m.status] ?? []).filter((t) => t !== "CANCEL").map((t) => (
              <Button key={t} variant="outline" size="sm" loading={busy === t} onClick={() => act(t, "transition", { action: t, reason: "" })}>
                {t.charAt(0) + t.slice(1).toLowerCase()}
              </Button>
            ))}
            {(transitions[m.status] ?? []).includes("CANCEL") && (
              <Button variant="danger" size="sm" onClick={() => setPendingCancel(!pendingCancel)}>Cancel market</Button>
            )}
          </div>
        </div>
        {pendingCancel && (
          <div className="flex gap-2 items-end">
            <Field label="Cancellation reason" hint="Open orders are cancelled and shares are refunded at 50 units when the market is settled as cancelled.">
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            </Field>
            <Button variant="danger" size="sm" disabled={!cancelReady || reason.trim().length < 5} onClick={() => act("CANCEL", "transition", { action: "CANCEL", reason })}>Confirm cancel</Button>
          </div>
        )}
        {m.status === "PENDING_APPROVAL" && m.requiresCompliance && (
          <div className="flex gap-2 items-end">
            <Field label="Compliance review note">
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
            </Field>
            <Button variant="outline" size="sm" disabled={note.length < 3} onClick={() => act("compliance", "compliance", { note })}>Record compliance review</Button>
          </div>
        )}
        {(m.status === "CLOSED" || m.status === "PAUSED" || m.status === "OPEN" || m.status === "PENDING_RESOLUTION") && (
          <div className="grid md:grid-cols-[120px_1fr_1fr_auto] gap-2 items-end border-t border-border pt-2">
            <Field label="Outcome">
              <select value={res.outcome} onChange={(e) => setRes({ ...res, outcome: e.target.value })}>
                <option>YES</option><option>NO</option><option>CANCELLED</option>
              </select>
            </Field>
            <Field label="Explanation"><input value={res.explanation} maxLength={2000} onChange={(e) => setRes({ ...res, explanation: e.target.value })} /></Field>
            <Field label="Evidence URL"><input value={res.evidenceUrl} onChange={(e) => setRes({ ...res, evidenceUrl: e.target.value })} /></Field>
            <Button variant="primary" size="sm" loading={busy === "resolve"} disabled={res.explanation.length < 10} onClick={() => act("resolve", "resolve", { outcome: res.outcome, explanation: res.explanation, evidenceUrl: res.evidenceUrl || null })}>Record resolution</Button>
          </div>
        )}
        {(m.status === "PENDING_RESOLUTION" || m.status === "RESOLVED") && (
          <div className="flex gap-2 items-center">
            <Button variant="outline" size="sm" loading={busy === "settle"} onClick={() => act("settle", "settle", {})}>Run settlement step</Button>
            <span className="text-xs text-ink-3">Repeat until complete. Each step is idempotent.</span>
          </div>
        )}
        {err ? <ActionError e={err} /> : null}
      </div>
    </Panel>
  );
}

function AdminUsers() {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const { data, error, loading } = useAsync(() => api<{ users: any[] }>(`/api/admin/users${term ? `?q=${encodeURIComponent(term)}` : ""}`, { method: "GET" }), [term]);
  return (
    <div className="flex flex-col gap-3">
      <form className="flex gap-2 max-w-md" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="8-digit User ID, email, or username" aria-label="Search users" />
        <Button type="submit" variant="outline">Search</Button>
      </form>
      {loading && !data && <Spinner />}
      {error && <Notice tone="error">{error}</Notice>}
      {data && data.users.length === 0 && <EmptyState title="No users found" />}
      {data && data.users.length > 0 && (
        <div className="panel overflow-x-auto">
          <table>
            <thead><tr><th>User ID</th><th>Username</th><th>Email</th><th>Status</th><th>Verified</th><th>Joined</th></tr></thead>
            <tbody className="tabular">
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td><Link className="hover:underline" to={`/admin/users/${u.id}`}>{u.public_id}</Link></td>
                  <td>{u.username ?? "—"}</td>
                  <td className="text-ink-2">{u.email}</td>
                  <td><StatusBadge status={u.status === "active" ? "OPEN" : "CANCELLED"} /> <span className="text-xs text-ink-2">{u.status}</span></td>
                  <td>{u.email_verified_at ? "Yes" : "No"}</td>
                  <td className="text-ink-2">{shortDate(u.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AdminUserDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useAsync(() => api<any>(`/api/admin/users/${id}`, { method: "GET" }), [id]);
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  const u = data.user;
  return (
    <div className="flex flex-col gap-3">
      <button className="text-base text-ink-2 hover:text-ink self-start" onClick={() => navigate("/admin/users")}>← Users</button>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title={`${u.public_id} · ${u.username ?? "no username"}`}>
          <dl className="grid grid-cols-[120px_1fr] gap-y-1 text-base">
            <dt className="text-ink-2">Email</dt><dd>{u.email}</dd>
            <dt className="text-ink-2">Status</dt><dd>{u.status}</dd>
            <dt className="text-ink-2">Admin role</dt><dd>{u.adminRole ?? "none"}</dd>
            <dt className="text-ink-2">Trading</dt><dd>{u.trading_restricted ? "restricted" : "allowed"}</dd>
            <dt className="text-ink-2">Transfers</dt><dd>{u.transfers_restricted ? "restricted" : "allowed"}</dd>
            <dt className="text-ink-2">Transfer limit</dt><dd className="tabular">{u.transferLimitUnits === null ? "default" : `${credits(u.transferLimitUnits)} Credits`}</dd>
            <dt className="text-ink-2">Available</dt><dd className="tabular">{credits(data.balance.availableUnits)} Credits</dd>
            <dt className="text-ink-2">Reserved</dt><dd className="tabular">{credits(data.balance.reservedUnits)} Credits</dd>
          </dl>
        </Panel>
        <UserActions id={id} restricted={{ trading: !!u.trading_restricted, transfers: !!u.transfers_restricted, suspended: u.status === "suspended" }} onDone={reload} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <WalletAdjust id={id} onDone={reload} />
        <PromoGrant id={id} onDone={reload} />
      </div>
      <Panel title="Ledger">
        <SimpleTable rows={data.ledger} cols={[["created_at", "Time", (v: number) => dateTime(v)], ["type", "Type"], ["amount_units", "Amount", (v: number) => signedCredits(v)], ["memo", "Memo"]]} />
      </Panel>
      <Panel title="Logins">
        <SimpleTable rows={data.logins} cols={[["created_at", "Time", (v: number) => dateTime(v)], ["success", "Result", (v: number) => (v ? "Success" : "Failed")], ["ip", "IP"]]} />
      </Panel>
      <Panel title="Admin actions on this user">
        <SimpleTable rows={data.audit} cols={[["created_at", "Time", (v: number) => dateTime(v)], ["action", "Action"], ["reason", "Reason"], ["actor_public_id", "By"]]} />
      </Panel>
    </div>
  );
}

function SimpleTable({ rows, cols }: { rows: any[]; cols: [string, string, ((v: any) => string)?][] }) {
  if (!rows || rows.length === 0) return <p className="text-base text-ink-2">Nothing recorded.</p>;
  return (
    <div className="overflow-x-auto">
      <table>
        <thead><tr>{cols.map((c) => <th key={c[0]}>{c[1]}</th>)}</tr></thead>
        <tbody className="tabular">
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => <td key={c[0]} className="text-ink-2">{r[c[0]] === null || r[c[0]] === undefined ? "—" : c[2] ? c[2](r[c[0]]) : String(r[c[0]])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UserActions({ id, restricted, onDone }: { id: string; restricted: { trading: boolean; transfers: boolean; suspended: boolean }; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [limit, setLimit] = useState("");
  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setErr(null);
    try {
      await api(`/api/admin/users/${id}/action`, { body: { action, reason, ...extra } });
      setReason("");
      onDone();
    } catch (e) {
      setErr(e);
    }
  };
  const needReason = reason.trim().length < 5;
  return (
    <Panel title="Account actions">
      <div className="flex flex-col gap-2">
        <Field label="Reason (recorded in audit log)" hint="At least 5 characters.">
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </Field>
        <div className="flex flex-wrap gap-1">
          <Button variant={restricted.suspended ? "outline" : "danger"} size="sm" disabled={needReason} onClick={() => act(restricted.suspended ? "RESTORE" : "SUSPEND")}>{restricted.suspended ? "Restore account" : "Suspend account"}</Button>
          <Button variant="outline" size="sm" disabled={needReason} onClick={() => act(restricted.trading ? "UNRESTRICT_TRADING" : "RESTRICT_TRADING")}>{restricted.trading ? "Allow trading" : "Restrict trading"}</Button>
          <Button variant="outline" size="sm" disabled={needReason} onClick={() => act(restricted.transfers ? "UNRESTRICT_TRANSFERS" : "RESTRICT_TRANSFERS")}>{restricted.transfers ? "Allow transfers" : "Restrict transfers"}</Button>
        </div>
        <div className="flex gap-2 items-end">
          <Field label="Transfer limit (Credits, empty = default)">
            <input inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} className="tabular" />
          </Field>
          <Button variant="outline" size="sm" disabled={needReason} onClick={() => act("SET_TRANSFER_LIMIT", { limitCredits: limit === "" ? null : Number(limit) })}>Set limit</Button>
        </div>
        {err ? <ActionError e={err} /> : null}
      </div>
    </Panel>
  );
}

function WalletAdjust({ id, onDone }: { id: string; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(() => newKey());
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api(`/api/admin/users/${id}/adjust`, { body: { amountCredits: Number(amount), reason, idempotencyKey: key } });
      setOk("Adjustment recorded in the ledger and audit log.");
      setAmount("");
      setReason("");
      setKey(newKey());
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Credit adjustment">
      <div className="flex flex-col gap-2">
        <Field label="Amount (Credits, negative to debit)">
          <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d-]/g, ""))} className="tabular" />
        </Field>
        <Field label="Reason" hint="At least 10 characters. Recorded permanently.">
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </Field>
        {err ? <ActionError e={err} /> : null}
        {ok && <Notice tone="success">{ok}</Notice>}
        <Button variant="outline" loading={busy} disabled={!amount || reason.trim().length < 10 || Number(amount) === 0} onClick={submit} className="self-start">Apply adjustment</Button>
      </div>
    </Panel>
  );
}

function PromoGrant({ id, onDone }: { id: string; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const submit = async () => {
    setErr(null);
    setOk(null);
    try {
      await api(`/api/admin/users/${id}/promo`, { body: { amountCredits: Number(amount), reason } });
      setOk("Promotional Credits granted.");
      setAmount("");
      setReason("");
      onDone();
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <Panel title="Promotional grant">
      <div className="flex flex-col gap-2">
        <Field label="Amount (Credits)">
          <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} className="tabular" />
        </Field>
        <Field label="Campaign reason" hint="At least 10 characters.">
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </Field>
        {err ? <ActionError e={err} /> : null}
        {ok && <Notice tone="success">{ok}</Notice>}
        <Button variant="outline" disabled={!amount || reason.trim().length < 10} onClick={submit} className="self-start">Grant Credits</Button>
      </div>
    </Panel>
  );
}

function Moderation() {
  const reports = useAsync(() => api<{ reports: any[] }>("/api/admin/reports", { method: "GET" }), []);
  const [err, setErr] = useState<unknown>(null);
  const moderate = async (commentId: string, action: string, reason: string) => {
    setErr(null);
    try {
      await api(`/api/admin/comments/${commentId}/moderate`, { body: { action, reason } });
      reports.reload();
    } catch (e) {
      setErr(e);
    }
  };
  const dismiss = async (reportId: string) => {
    setErr(null);
    try {
      await api(`/api/admin/reports/${reportId}/dismiss`, { method: "POST", body: {} });
      reports.reload();
    } catch (e) {
      setErr(e);
    }
  };
  if (reports.loading && !reports.data) return <Spinner />;
  const rows = reports.data?.reports ?? [];
  return (
    <div className="flex flex-col gap-3">
      {err ? <ActionError e={err} /> : null}
      {rows.length === 0 && <EmptyState title="No reports in this queue" />}
      {rows.map((r) => (
        <Panel key={r.id ?? r.report_id}>
          <div className="flex flex-col gap-2 text-base">
            <div className="text-xs text-ink-3">Report on comment {r.comment_id} · {dateTime(r.created_at)}</div>
            <p className="text-ink-2">Reason: {r.reason}</p>
            <p className="whitespace-pre-line border-l-2 border-border pl-2">{r.body ?? "—"}</p>
            <div className="flex gap-1 flex-wrap">
              <Button variant="outline" size="sm" onClick={() => moderate(r.comment_id, "HIDE", "Hidden after report review")}>Hide comment</Button>
              <Button variant="danger" size="sm" onClick={() => moderate(r.comment_id, "REMOVE", "Removed after report review")}>Remove comment</Button>
              <Button variant="ghost" size="sm" onClick={() => dismiss(r.id ?? r.report_id)}>Dismiss report</Button>
            </div>
          </div>
        </Panel>
      ))}
    </div>
  );
}

function Disputes() {
  const { data, loading, error, reload } = useAsync(() => api<{ disputes: any[] }>("/api/admin/disputes", { method: "GET" }), []);
  const [note, setNote] = useState<Record<string, string>>({});
  const [err, setErr] = useState<unknown>(null);
  const decide = async (id: string, decision: "UPHELD" | "DISMISSED") => {
    setErr(null);
    try {
      await api(`/api/admin/disputes/${id}`, { body: { decision, note: note[id] ?? "" } });
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data || data.disputes.length === 0) return <EmptyState title="No disputes" body="Disputes filed on resolved markets appear here." />;
  return (
    <div className="flex flex-col gap-3">
      {err ? <ActionError e={err} /> : null}
      {data.disputes.map((d) => (
        <Panel key={d.id}>
          <div className="flex flex-col gap-2 text-base">
            <div className="flex gap-2 items-center flex-wrap text-xs text-ink-3">
              <Link to={`/markets/${d.slug}`} className="text-ink-2 hover:underline">{d.question}</Link>
              <span>Filed by {d.public_id} · {dateTime(d.created_at)}</span>
              <StatusBadge status={d.status} />
            </div>
            <p className="whitespace-pre-line">{d.reason}</p>
            {d.status === "OPEN" && (
              <div className="flex gap-2 items-end flex-wrap">
                <Field label="Decision note"><input value={note[d.id] ?? ""} onChange={(e) => setNote({ ...note, [d.id]: e.target.value })} maxLength={1000} /></Field>
                <Button variant="outline" size="sm" disabled={(note[d.id] ?? "").length < 3} onClick={() => decide(d.id, "UPHELD")}>Uphold (re-review)</Button>
                <Button variant="ghost" size="sm" disabled={(note[d.id] ?? "").length < 3} onClick={() => decide(d.id, "DISMISSED")}>Dismiss</Button>
              </div>
            )}
          </div>
        </Panel>
      ))}
    </div>
  );
}

function AdminPayments() {
  const { data, error } = useAsync(() => api<any>("/api/payments/status", { method: "GET" }), []);
  return (
    <div className="flex flex-col gap-3">
      <Notice>
        Funding and withdrawals are {data?.enabled ? "enabled" : "locked"}. The PAYMENT_OPERATIONS_ENABLED switch is a Cloudflare Pages secret and cannot be changed from this console.
      </Notice>
      {error && <Notice tone="error">{error}</Notice>}
      {!data?.enabled && <EmptyState title="Payment review is locked" body="Funding requests, withdrawals, and payout details are unavailable until the platform enables payment operations." />}
    </div>
  );
}

function AdminSettings() {
  const { data, error, loading, reload } = useAsync(() => api<{ settings: Record<string, any>; rules: Record<string, any> }>("/api/admin/settings", { method: "GET" }), []);
  const [draft, setDraft] = useState<Record<string, any>>({});
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return null;
  const rules = data.rules;
  const val = (k: string) => (k in draft ? draft[k] : data.settings[k]);
  const save = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api("/api/admin/settings", { method: "PATCH", body: draft });
      setDraft({});
      setOk("Settings saved and recorded in the audit log.");
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
    <Panel title="Platform settings" action={<Button variant="primary" size="sm" loading={busy} disabled={Object.keys(draft).length === 0} onClick={save}>Save {Object.keys(draft).length || ""}</Button>}>
      <div className="flex flex-col gap-3">
        <p className="text-base text-ink-2">Changes take effect immediately, without a redeploy. Secrets are not editable here.</p>
        {err ? <ActionError e={err} /> : null}
        {ok && <Notice tone="success">{ok}</Notice>}
        <div className="grid md:grid-cols-2 gap-3">
          {Object.entries(rules).filter(([k]) => !DEDICATED_SETTING_KEYS.includes(k)).map(([k, r]: [string, any]) => (
            <div key={k} className="flex flex-col gap-1">
              {r.type === "bool" ? (
                <label className="flex items-center gap-2 text-base cursor-pointer">
                  <input type="checkbox" className="h-4 w-4 !p-0 accent-accent" checked={!!val(k) && val(k) !== "false"} onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })} />
                  {k.replace(/_/g, " ")}
                </label>
              ) : (
                <Field label={k.replace(/_/g, " ")} hint={r.min !== undefined ? `${r.min} to ${r.max}` : undefined}>
                  <input
                    value={String(val(k) ?? "")}
                    onChange={(e) => setDraft({ ...draft, [k]: r.type === "int" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value })}
                    inputMode={r.type === "int" ? "numeric" : undefined}
                    className="tabular"
                  />
                </Field>
              )}
            </div>
          ))}
        </div>
      </div>
    </Panel>
    <EmailVerificationPanel required={val("email_verification_required") === true} onSaved={reload} />
    <AppearanceBrandingPanel settings={data.settings} onSaved={reload} />
    <AnnouncementsPanel />
    <EmailConfigPanel />
    </div>
  );
}

const DEDICATED_SETTING_KEYS = [
  "email_verification_required",
  "site_name",
  "default_theme",
  "brand_accent_color",
  "site_logo_url",
  "site_announcement",
];

function EmailVerificationPanel({ required, onSaved }: { required: boolean; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const save = async (value: boolean) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api("/api/admin/settings", { method: "PATCH", body: { email_verification_required: value } });
      setOk(value ? "Email verification is ON. New registrations must verify by email code before signing in." : "Email verification is OFF. New registrations can sign in immediately, without a code.");
      onSaved();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Email verification" action={<span className={required ? "text-sm text-yes" : "text-sm text-warn"}>{required ? "Required (ON)" : "Not required (OFF)"}</span>}>
      <div className="flex flex-col gap-3 max-w-xl">
        <p className="text-base text-ink-2">
          When <span className="text-ink">ON</span>, new accounts must enter the six-digit code emailed to them before they can sign in, and Resend must be configured
          below. When <span className="text-ink">OFF</span>, new accounts can sign in immediately and signup never depends on the email provider. Existing unverified
          accounts are handled by the same rule — turning verification off lets them sign in; turning it back on requires verification again. Changes are stored in
          the database, enforced by the server, and written to the audit log.
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant={required ? "outline" : "primary"} size="sm" loading={busy} disabled={busy || required} onClick={() => save(true)}>
            Require email verification
          </Button>
          <Button variant={!required ? "outline" : "primary"} size="sm" loading={busy} disabled={busy || !required} onClick={() => save(false)}>
            Turn email verification off
          </Button>
        </div>
        {err ? <ActionError e={err} /> : null}
        {ok && <Notice tone="success">{ok}</Notice>}
      </div>
    </Panel>
  );
}

function AppearanceBrandingPanel({ settings, onSaved }: { settings: Record<string, any>; onSaved: () => void }) {
  const [siteName, setSiteName] = useState<string | null>(null);
  const [defaultTheme, setDefaultTheme] = useState<string | null>(null);
  const [accent, setAccent] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const save = async (kind: string, body: Record<string, unknown>) => {
    setBusy(kind);
    setErr(null);
    setOk(null);
    try {
      await api("/api/admin/settings", { method: "PATCH", body });
      setOk("Branding saved. It applies to all visitors immediately.");
      onSaved();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  const uploadLogo = async (file: File | null) => {
    if (!file) return;
    setBusy("logo-upload");
    setErr(null);
    setOk(null);
    try {
      const fd = new FormData();
      fd.set("kind", "site_logo");
      fd.set("file", file);
      const r = await api<{ media: { url: string } }>("/api/media", { method: "POST", body: fd });
      setLogoUrl(r.media.url);
      setOk("Logo uploaded. Click Save branding to publish it.");
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  const accentValue = accent ?? settings.brand_accent_color ?? "#3D7BF6";
  return (
    <Panel title="Appearance and branding">
      <div className="flex flex-col gap-3 max-w-xl">
        <p className="text-base text-ink-2">
          Site name, logo, accent color, default theme, and announcement banner. Each visitor keeps their own light/dark/system choice on top of the site default;
          the accent color applies platform-wide.
        </p>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Site name">
            <input value={siteName ?? settings.site_name ?? ""} maxLength={60} onChange={(e) => setSiteName(e.target.value)} />
          </Field>
          <Field label="Default theme">
            <select value={defaultTheme ?? settings.default_theme ?? "system"} onChange={(e) => setDefaultTheme(e.target.value)}>
              <option value="system">System default</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </Field>
          <Field label="Brand accent color" hint={accentValue}>
            <div className="flex gap-2 items-center">
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(accentValue) ? accentValue : "#3D7BF6"}
                onChange={(e) => setAccent(e.target.value)}
                className="!h-8 w-12 !px-1"
                aria-label="Brand accent color picker"
              />
              <input value={accentValue} maxLength={7} onChange={(e) => setAccent(e.target.value)} className="tabular flex-1" aria-label="Brand accent color hex value" />
            </div>
          </Field>
          <Field label="Logo URL" hint="An https URL, or upload a logo below. Leave empty to use the site name only.">
            <input value={logoUrl ?? settings.site_logo_url ?? ""} maxLength={500} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://… or /api/media/…" />
          </Field>
        </div>
        <Field label="Upload logo (PNG, JPEG, or WebP, up to 2 MB)">
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy !== null} onChange={(e) => void uploadLogo(e.target.files?.[0] ?? null)} className="!h-auto py-1.5" />
        </Field>
        <Field label="Site announcement banner" hint="Shown under the header to every visitor. Leave empty to hide it.">
          <input value={announcement ?? settings.site_announcement ?? ""} maxLength={300} onChange={(e) => setAnnouncement(e.target.value)} placeholder="Scheduled maintenance Sunday 02:00 UTC" />
        </Field>
        {err ? <ActionError e={err} /> : null}
        {ok && <Notice tone="success">{ok}</Notice>}
        <div>
          <Button
            variant="primary"
            size="sm"
            loading={busy === "save"}
            disabled={busy !== null}
            onClick={() =>
              save("save", {
                site_name: (siteName ?? settings.site_name ?? "Oddly").trim() || "Oddly",
                default_theme: defaultTheme ?? settings.default_theme ?? "system",
                brand_accent_color: accentValue,
                site_logo_url: (logoUrl ?? settings.site_logo_url ?? "").trim(),
                site_announcement: (announcement ?? settings.site_announcement ?? "").trim(),
              })
            }
          >
            Save branding
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function AnnouncementsPanel() {
  const list = useAsync(() => api<{ announcements: any[] }>("/api/announcements", { method: "GET" }), []);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const publish = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api("/api/admin/announcements", { body: { title: title.trim(), body: body.trim() } });
      setTitle("");
      setBody("");
      setOk("Announcement published to all active accounts.");
      list.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Announcements">
      <div className="flex flex-col gap-3 max-w-xl">
        <p className="text-base text-ink-2">Publishing creates an in-app announcement and notifies every active account. This is separate from the settings banner above.</p>
        <Field label="Title"><input value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Body"><textarea rows={3} className="!h-auto py-2" value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} /></Field>
        {err ? <ActionError e={err} /> : null}
        {ok && <Notice tone="success">{ok}</Notice>}
        <div>
          <Button variant="outline" size="sm" loading={busy} disabled={busy || title.trim().length < 3 || !body.trim()} onClick={publish}>
            Publish announcement
          </Button>
        </div>
        {(list.data?.announcements.length ?? 0) > 0 && (
          <div className="border-t border-border pt-2 flex flex-col gap-1">
            {list.data!.announcements.slice(0, 5).map((a) => (
              <div key={a.id} className="text-sm text-ink-2">
                <span className="text-ink">{a.title}</span> · {dateTime(a.published_at)}
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

type EmailStatus = {
  provider: string;
  apiKeyConfigured: boolean;
  apiKeyUpdatedAt: number | null;
  senderAddress: string;
  configured: boolean;
  lastTest: { at: number; ok: boolean; message: string } | null;
};

function EmailConfigPanel() {
  const { data, error, loading, reload } = useAsync(() => api<EmailStatus>("/api/admin/email-config", { method: "GET" }), []);
  const [keyInput, setKeyInput] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const [sender, setSender] = useState<string | null>(null);
  const [senderError, setSenderError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState<null | "key" | "sender" | "test" | "clear">(null);
  const inFlight = useRef(false);
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  if (loading && !data) return <Panel title="Email configuration"><Spinner /></Panel>;
  if (error) return <Panel title="Email configuration"><Notice tone="error">{error}</Notice></Panel>;
  if (!data) return null;

  // Runs one action at a time; a ref blocks duplicate submissions before React re-renders.
  const run = async (kind: "key" | "sender" | "test" | "clear", fn: () => Promise<boolean>): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(kind);
    setErr(null);
    setOk(null);
    try {
      return await fn();
    } catch (e) {
      setErr(e);
      return false;
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const saveKey = async () => {
    const k = keyInput.trim();
    if (!k) return setKeyError("Enter the Resend API key.");
    if (!/^re_/.test(k)) return setKeyError("Resend API keys start with re_.");
    setKeyError(null);
    const saved = await run("key", async () => {
      await api("/api/admin/email-config/api-key", { method: "PUT", body: { apiKey: k } });
      return true;
    });
    if (saved) {
      setKeyInput("");
      setOk("API key saved and encrypted. It cannot be displayed again.");
      reload();
    }
  };

  const saveSender = async () => {
    const v = (sender ?? data.senderAddress).trim();
    if (!v) return setSenderError("Enter a sender address.");
    setSenderError(null);
    const saved = await run("sender", async () => {
      await api("/api/admin/email-config/sender", { method: "PUT", body: { senderAddress: v } });
      return true;
    });
    if (saved) {
      setSender(null);
      setOk("Sender address saved.");
      reload();
    }
  };

  const sendTest = async () => {
    setTestResult(null);
    await run("test", async () => {
      const r = await api<{ ok: boolean; message: string }>("/api/admin/email-config/test", { method: "POST", body: {} });
      setTestResult(r);
      return true;
    });
    reload();
  };

  const clearKey = async () => {
    const removed = await run("clear", async () => {
      await api("/api/admin/email-config/api-key/clear", { method: "POST", body: { confirm: confirmText } });
      return true;
    });
    if (removed) {
      setConfirming(false);
      setConfirmText("");
      setTestResult(null);
      setOk("API key removed.");
      reload();
    }
  };

  const last = data.lastTest;
  return (
    <Panel title="Email configuration" action={<span className="text-sm text-ink-3">Provider: Resend</span>}>
      <div className="flex flex-col gap-4">
        <p className="text-base text-ink-2">
          Used for verification and password reset codes. The API key is encrypted before it is stored and is never shown again. Only the sender address is visible here.
        </p>
        <div className="grid md:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-sm text-ink-3">API key status</span>
            <span className={data.apiKeyConfigured ? "text-base text-yes" : "text-base text-ink-2"}>
              {data.apiKeyConfigured ? "API key configured" : "Not configured"}
            </span>
            {data.apiKeyUpdatedAt ? <span className="text-xs text-ink-3">Updated {dateTime(data.apiKeyUpdatedAt)}</span> : null}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-sm text-ink-3">Email delivery</span>
            <span className={data.configured ? "text-base text-yes" : "text-base text-warn"}>
              {data.configured ? "Ready" : "Incomplete: add an API key and sender address"}
            </span>
          </div>
        </div>

        {err ? <ActionError e={err} /> : null}
        {ok ? <Notice tone="success">{ok}</Notice> : null}

        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void saveKey(); }}>
          <Field label="Resend API key" error={keyError} hint={data.apiKeyConfigured ? "Enter a new key only to replace the saved one." : "Starts with re_. Stored encrypted."}>
            <input
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              value={keyInput}
              disabled={busy !== null}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder={data.apiKeyConfigured ? "Replace API key" : "re_..."}
              className="tabular"
            />
          </Field>
          <div>
            <Button type="submit" variant="primary" size="sm" loading={busy === "key"} disabled={busy !== null || !keyInput.trim()}>
              {data.apiKeyConfigured ? "Replace API key" : "Save API key"}
            </Button>
          </div>
        </form>

        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void saveSender(); }}>
          <Field label="Sender address" error={senderError} hint="For example: Oddly <noreply@yourdomain.com>. The domain must be verified in Resend.">
            <input
              type="text"
              value={sender ?? data.senderAddress}
              disabled={busy !== null}
              onChange={(e) => setSender(e.target.value)}
              placeholder="Oddly <noreply@yourdomain.com>"
              maxLength={200}
            />
          </Field>
          <div>
            <Button type="submit" variant="outline" size="sm" loading={busy === "sender"} disabled={busy !== null || !(sender ?? data.senderAddress).trim()}>
              Save sender address
            </Button>
          </div>
        </form>

        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" loading={busy === "test"} disabled={busy !== null || !data.configured} onClick={sendTest}>
              Send test email
            </Button>
            <span className="text-xs text-ink-3">Sends to your administrator address.</span>
          </div>
          {testResult ? <Notice tone={testResult.ok ? "success" : "error"}>{testResult.message}</Notice> : null}
          {last && !testResult ? (
            <Notice tone={last.ok ? "success" : "error"}>
              Last test {dateTime(last.at)}: {last.message}
            </Notice>
          ) : null}
        </div>

        {data.apiKeyConfigured ? (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            {!confirming ? (
              <div>
                <Button variant="danger" size="sm" disabled={busy !== null} onClick={() => setConfirming(true)}>Remove API key</Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <Notice tone="warn">Removing the key stops all verification and password reset emails until a new key is saved.</Notice>
                <Field label="Type REMOVE to confirm">
                  <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" disabled={busy !== null} />
                </Field>
                <div className="flex gap-2">
                  <Button variant="danger" size="sm" loading={busy === "clear"} disabled={busy !== null || confirmText !== "REMOVE"} onClick={clearKey}>Confirm removal</Button>
                  <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => { setConfirming(false); setConfirmText(""); }}>Cancel</Button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function AdminCategories() {
  const { data, error, loading, reload } = useAsync(() => api<{ categories: any[] }>("/api/admin/categories", { method: "GET" }), []);
  const [name, setName] = useState("");
  const [pr, setPr] = useState(false);
  const [rc, setRc] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const create = async () => {
    setErr(null);
    try {
      await api("/api/admin/categories", { body: { name, publishRestricted: pr, requiresCompliance: rc } });
      setName("");
      setPr(false);
      setRc(false);
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  const toggle = async (c: any, patch: Record<string, unknown>) => {
    setErr(null);
    try {
      await api(`/api/admin/categories/${c.id}`, { method: "PATCH", body: patch });
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  return (
    <div className="flex flex-col gap-3">
      <Panel title="Add category">
        <div className="flex flex-col gap-2 max-w-md">
          <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></Field>
          <label className="flex items-center gap-2 text-base"><input type="checkbox" className="h-4 w-4 !p-0 accent-accent" checked={pr} onChange={(e) => setPr(e.target.checked)} /> Publishing restricted (requires compliance review)</label>
          <label className="flex items-center gap-2 text-base"><input type="checkbox" className="h-4 w-4 !p-0 accent-accent" checked={rc} onChange={(e) => setRc(e.target.checked)} /> Markets require compliance review</label>
          {err ? <ActionError e={err} /> : null}
          <Button variant="outline" disabled={name.trim().length < 2} onClick={create} className="self-start">Add category</Button>
        </div>
      </Panel>
      <div className="panel overflow-x-auto">
        <table>
          <thead><tr><th>Name</th><th>Enabled</th><th>Publishing restricted</th><th>Compliance review</th></tr></thead>
          <tbody>
            {(data?.categories ?? []).map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td><input type="checkbox" className="h-4 w-4 !p-0 accent-accent" checked={!!c.enabled} onChange={(e) => toggle(c, { enabled: e.target.checked })} aria-label={`Enable ${c.name}`} /></td>
                <td><input type="checkbox" className="h-4 w-4 !p-0 accent-accent" checked={!!c.publish_restricted} onChange={(e) => toggle(c, { publishRestricted: e.target.checked })} aria-label={`Restrict ${c.name}`} /></td>
                <td><input type="checkbox" className="h-4 w-4 !p-0 accent-accent" checked={!!c.requires_compliance} onChange={(e) => toggle(c, { requiresCompliance: e.target.checked })} aria-label={`Compliance ${c.name}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AdminAdmins() {
  const { data, error, loading, reload } = useAsync(() => api<{ admins: any[] }>("/api/admin/admins", { method: "GET" }), []);
  const [pid, setPid] = useState("");
  const [role, setRole] = useState("moderator");
  const [err, setErr] = useState<unknown>(null);
  const add = async () => {
    setErr(null);
    try {
      await api("/api/admin/admins", { body: { publicId: pid, role } });
      setPid("");
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  const disable = async (userId: string) => {
    setErr(null);
    try {
      await api(`/api/admin/admins/${userId}/disable`, { method: "POST", body: {} });
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  return (
    <div className="flex flex-col gap-3">
      <Panel title="Grant administrator role">
        <div className="flex gap-2 items-end flex-wrap">
          <Field label="User ID"><input inputMode="numeric" maxLength={8} value={pid} onChange={(e) => setPid(e.target.value.replace(/\D/g, ""))} className="tabular" /></Field>
          <Field label="Role">
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="moderator">Moderator</option>
              <option value="admin">Admin</option>
              <option value="superadmin">Superadmin</option>
            </select>
          </Field>
          <Button variant="outline" disabled={pid.length !== 8} onClick={add}>Grant role</Button>
        </div>
        <p className="text-xs text-ink-3 mt-2">Roles are separated: moderators handle reports, admins manage markets and users, superadmins manage roles and settings.</p>
        {err ? <div className="mt-2"><ActionError e={err} /></div> : null}
      </Panel>
      <div className="panel overflow-x-auto">
        <table>
          <thead><tr><th>User ID</th><th>Email</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody className="tabular">
            {(data?.admins ?? []).map((a) => (
              <tr key={a.user_id}>
                <td>{a.public_id}</td><td className="text-ink-2">{a.email}</td><td>{a.role}</td>
                <td>{a.disabled_at ? "Disabled" : "Active"}</td>
                <td className="text-right">{!a.disabled_at && <Button variant="ghost" size="sm" onClick={() => disable(a.user_id)}>Disable</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AuditLog() {
  const { data, error, loading } = useAsync(() => api<{ entries: any[] }>("/api/admin/audit", { method: "GET" }), []);
  if (loading && !data) return <Spinner />;
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data || data.entries.length === 0) return <EmptyState title="No audit entries" />;
  return (
    <div className="panel overflow-x-auto">
      <SimpleTable rows={data.entries} cols={[["created_at", "Time", (v: number) => dateTime(v)], ["actor_public_id", "Actor"], ["action", "Action"], ["entity_type", "Entity"], ["entity_id", "Entity ID"], ["reason", "Reason"]]} />
    </div>
  );
}
