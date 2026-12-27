import { useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAsync } from "../lib/useAsync";
import { dateTime, timeAgo } from "../lib/format";
import { useTheme, type ThemePreference } from "../lib/theme";
import { useSiteSettings } from "../lib/settings";
import { Button, EmptyState, Field, Notice, Panel, Spinner } from "../lib/ui";
import { useNavigate } from "react-router-dom";

export function Account() {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <div className="flex flex-col gap-3">
        <ProfilePanel />
        <AppearancePanel />
        <PasswordPanel />
      </div>
      <div className="flex flex-col gap-3">
        <SessionsPanel />
        <LoginHistoryPanel />
        <DeletePanel />
      </div>
    </div>
  );
}

function ProfilePanel() {
  const { me, refresh } = useAuth();
  const { data, loading, error, reload } = useAsync(() => api<{ profile: any }>("/api/account/profile", { method: "GET" }), []);
  const p = data?.profile;
  const [form, setForm] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cur = form ?? {
    username: p?.username ?? "",
    displayName: p?.displayName ?? "",
    bio: p?.bio ?? "",
    isPublicProfile: p?.isPublicProfile ?? true,
    showPositions: p?.showPositions ?? true,
    notifyEmail: p?.notifyEmail ?? false,
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api("/api/account/profile", { method: "PATCH", body: cur });
      setMsg("Profile saved.");
      setForm(null);
      reload();
      await refresh();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };
  if (loading && !p) return <Panel title="Profile"><Spinner /></Panel>;
  if (error) return <Panel title="Profile"><Notice tone="error">{error}</Notice></Panel>;
  return (
    <Panel title="Profile">
      <div className="flex flex-col gap-3">
        <div className="text-base text-ink-2">
          Your public User ID <span className="text-ink font-medium tabular">{me?.publicId}</span>. It cannot be changed.
        </div>
        <Field label="Username" hint="3 to 24 letters, numbers, or underscores.">
          <input value={cur.username} maxLength={24} onChange={(e) => setForm({ ...cur, username: e.target.value })} />
        </Field>
        <Field label="Display name">
          <input value={cur.displayName} maxLength={60} onChange={(e) => setForm({ ...cur, displayName: e.target.value })} />
        </Field>
        <Field label="Bio">
          <textarea rows={3} value={cur.bio} maxLength={280} onChange={(e) => setForm({ ...cur, bio: e.target.value })} className="!h-auto py-2" />
        </Field>
        <Check label="Public profile" checked={cur.isPublicProfile} onChange={(v) => setForm({ ...cur, isPublicProfile: v })} />
        <Check label="Show my open positions on my profile" checked={cur.showPositions} onChange={(v) => setForm({ ...cur, showPositions: v })} />
        <Check label="Email me about notifications" checked={cur.notifyEmail} onChange={(v) => setForm({ ...cur, notifyEmail: v })} />
        {err && <Notice tone="error">{err}</Notice>}
        {msg && <Notice tone="success">{msg}</Notice>}
        <Button variant="primary" loading={busy} disabled={!form} onClick={save} className="self-start">Save profile</Button>
      </div>
    </Panel>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-base cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 !p-0 accent-accent" />
      {label}
    </label>
  );
}

function AppearancePanel() {
  const { preference, resolved, setPreference } = useTheme();
  const { settings } = useSiteSettings();
  const options: { id: ThemePreference; label: string; hint: string }[] = [
    { id: "light", label: "Light", hint: "Light background, dark text" },
    { id: "dark", label: "Dark", hint: "Dark background, light text" },
    { id: "system", label: "System", hint: "Follows your device setting" },
  ];
  return (
    <Panel title="Appearance">
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Theme">
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={preference === o.id}
              onClick={() => setPreference(o.id)}
              className={`btn h-9 ${preference === o.id ? "btn-outline text-ink" : "btn-ghost"}`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-ink-3">
          Currently showing: {resolved === "light" ? "Light" : "Dark"} theme. Your choice is saved on this device and applies across Oddly.
          {settings ? ` The site default is ${settings.defaultTheme}.` : ""}
        </p>
      </div>
    </Panel>
  );
}

function PasswordPanel() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/account/password", { body: { currentPassword: current, newPassword: next } });
      setMsg("Password changed. Other sessions were signed out. Log in again.");
      await refresh();
      setTimeout(() => navigate("/login"), 800);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not change password.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Change password">
      <div className="flex flex-col gap-3">
        <Field label="Current password">
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" hint="At least 10 characters.">
          <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        {err && <Notice tone="error">{err}</Notice>}
        {msg && <Notice tone="success">{msg}</Notice>}
        <Button variant="outline" loading={busy} disabled={!current || next.length < 10} onClick={submit} className="self-start">Change password</Button>
      </div>
    </Panel>
  );
}

function SessionsPanel() {
  const { data, loading, error, reload } = useAsync(() => api<{ sessions: any[] }>("/api/account/sessions", { method: "GET" }), []);
  const [err, setErr] = useState<string | null>(null);
  const revoke = async (id: string) => {
    setErr(null);
    try {
      await api(`/api/account/sessions/${id}`, { method: "DELETE" });
      reload();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not sign out that session.");
    }
  };
  return (
    <Panel title="Active sessions">
      {loading && !data ? <Spinner /> : error ? <Notice tone="error">{error}</Notice> : (
        <div className="flex flex-col gap-2">
          {err && <Notice tone="error">{err}</Notice>}
          {(data?.sessions ?? []).map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-2 text-base border-b border-border pb-2 last:border-0">
              <div className="min-w-0">
                <div className="text-ink">{s.current ? "This session" : "Session"}</div>
                <div className="text-xs text-ink-3 truncate">{s.userAgent ?? "Unknown device"} · last active {timeAgo(s.lastSeenAt)}</div>
              </div>
              {!s.current && <Button variant="ghost" size="sm" onClick={() => revoke(s.id)}>Sign out</Button>}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function LoginHistoryPanel() {
  const { data, loading, error } = useAsync(() => api<{ events: any[] }>("/api/account/logins", { method: "GET" }), []);
  if (loading && !data) return <Panel title="Login history"><Spinner /></Panel>;
  if (error) return <Panel title="Login history"><Notice tone="error">{error}</Notice></Panel>;
  if ((data?.events.length ?? 0) === 0) return <Panel title="Login history"><EmptyState title="No login events" /></Panel>;
  return (
    <Panel title="Login history">
      <div className="overflow-x-auto">
        <table>
          <thead><tr><th>Time</th><th>Result</th><th>IP</th></tr></thead>
          <tbody className="tabular">
            {data!.events.map((e) => (
              <tr key={e.id}>
                <td className="text-ink-2 whitespace-nowrap">{dateTime(e.created_at)}</td>
                <td className={e.success ? "text-yes" : "text-no"}>{e.success ? "Success" : "Failed"}</td>
                <td className="text-ink-2">{e.ip ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function DeletePanel() {
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const del = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/account/delete", { body: { password } });
      await refresh();
      navigate("/");
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not delete the account.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Delete account">
      <div className="flex flex-col gap-3 text-base">
        <p className="text-ink-2">Deleting your account signs you out and removes your profile from public view. Open orders are cancelled. Ledger history is retained for accounting.</p>
        <Field label="Password">
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {err && <Notice tone="error">{err}</Notice>}
        <Button variant="danger" loading={busy} disabled={!password} onClick={del} className="self-start">Delete account</Button>
      </div>
    </Panel>
  );
}
