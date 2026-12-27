import { useEffect, useState } from "react";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { Button, Card, Input, Label, Textarea, Spinner, Badge, PageHeader } from "../components/ui";
import { classNames, fmtDate, fmtTime } from "../lib/utils";
import { User as UserIcon, Mail, Shield, Lock, LogOut, Edit3, CheckCircle2 } from "lucide-react";

export function ProfilePage() {
  const { user, profile, balance, notifications, role, refresh, logout, isAdmin } = useAuth();
  const [tab, setTab] = useState<"profile" | "privacy" | "security" | "notifications">("profile");
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const tabBtn = (id: typeof tab, label: string) => (
    <button onClick={() => setTab(id)} className={classNames("rounded-xl px-4 py-2 text-sm font-semibold transition-all", tab === id ? "bg-violet-500/20 text-violet-200" : "text-muted-foreground hover:text-foreground")}>{label}</button>
  );

  const signOut = async () => {
    await logout();
    window.location.href = "/";
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile"
        subtitle="Manage your account, privacy, and security settings."
        actions={<div className="flex items-center gap-2"><Badge tone="brand">{role ? titleCase(role) : "user"}</Badge>
          <Button variant="danger" size="sm" onClick={signOut}><LogOut size={14} /> Sign out</Button></div>}
      />

      <div className="flex flex-wrap gap-1 rounded-2xl border border-border bg-bg-subtle p-1 w-fit">
        {tabBtn("profile", "Profile")}
        {tabBtn("privacy", "Privacy")}
        {tabBtn("security", "Security")}
        {tabBtn("notifications", "Notifications")}
      </div>

      {tab === "profile" && <ProfileTab profile={profile} balance={balance} msg={msg} setMsg={setMsg} refresh={refresh} />}
      {tab === "privacy" && <PrivacyTab profile={profile} msg={msg} setMsg={setMsg} refresh={refresh} />}
      {tab === "security" && <SecurityTab msg={msg} setMsg={setMsg} />}
      {tab === "notifications" && <NotificationsTab notifications={notifications} msg={msg} setMsg={setMsg} refresh={refresh} />}
    </div>
  );
}

function ProfileTab({ profile, balance, msg, setMsg, refresh }: any) {
  const { user } = useAuth();
  const [displayName, setDisplayName] = useState(profile?.displayName ?? "");
  const [username, setUsername] = useState(profile?.username ?? "");
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [location, setLocation] = useState(profile?.location ?? "");
  const [website, setWebsite] = useState(profile?.website ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName ?? "");
      setUsername(profile.username ?? "");
      setBio(profile.bio ?? "");
      setLocation(profile.location ?? "");
      setWebsite(profile.website ?? "");
    }
  }, [profile]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api.put("/api/profile", { displayName, username, bio, location, website });
      setMsg({ tone: "ok", text: "Profile updated." });
      await refresh();
    } catch (e: any) {
      setMsg({ tone: "err", text: e?.message || "Update failed" });
    } finally { setBusy(false); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="p-6 lg:col-span-1">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-br from-violet-600 to-fuchsia-600 text-3xl font-bold text-white shadow-lg shadow-violet-900/40">
            {(displayName || username || "U")[0].toUpperCase()}
          </div>
          <h2 className="mt-3 text-lg font-bold">{displayName || "—"}</h2>
          <div className="text-sm text-muted-foreground">@{username || "—"}</div>
          <div className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><Mail size={12} /> {user?.email}</div>
          <div className="mt-4 grid w-full grid-cols-2 gap-2 text-left">
            <div className="rounded-xl border border-border bg-bg-subtle p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Balance</div>
              <div className="font-mono-nums text-lg font-bold text-emerald-400">{balance?.available?.toLocaleString() ?? "0"}</div>
            </div>
            <div className="rounded-xl border border-border bg-bg-subtle p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Total earned</div>
              <div className="font-mono-nums text-lg font-bold">{balance?.totalEarned?.toLocaleString() ?? "0"}</div>
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-6 lg:col-span-2">
        <h3 className="text-base font-bold">Edit profile</h3>
        <form onSubmit={save} className="mt-4 grid grid-cols-2 gap-4">
          <div className="col-span-1">
            <Label htmlFor="displayName">Display name</Label>
            <Input id="displayName" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} className="mt-1.5" />
          </div>
          <div>
            <Label htmlFor="username">Username</Label>
            <Input id="username" value={username} onChange={(e) => setUsername(e.target.value)} minLength={3} maxLength={30} pattern="[a-zA-Z0-9_.]+" className="mt-1.5" />
          </div>
          <div className="col-span-2">
            <Label htmlFor="bio">Bio</Label>
            <Textarea id="bio" rows={3} maxLength={500} value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Tell others about yourself." className="mt-1.5" />
          </div>
          <div>
            <Label htmlFor="location">Location</Label>
            <Input id="location" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={100} className="mt-1.5" />
          </div>
          <div>
            <Label htmlFor="website">Website</Label>
            <Input id="website" type="url" value={website} onChange={(e) => setWebsite(e.target.value)} maxLength={200} placeholder="https://" className="mt-1.5" />
          </div>
          {msg && <div className={classNames("col-span-2 rounded-lg p-2.5 text-xs font-semibold", msg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300")}>{msg.text}</div>}
          <div className="col-span-2 flex items-center justify-end gap-2">
            <Button type="submit" disabled={busy}>{busy ? <Spinner /> : <><CheckCircle2 size={14} /> Save</>}</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

function PrivacyTab({ profile, msg, setMsg, refresh }: any) {
  const [privacyProfile, setPrivacyProfile] = useState(profile?.privacyProfile ?? "public");
  const [privacyActivity, setPrivacyActivity] = useState(profile?.privacyActivity ?? "public");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      await api.put("/api/profile", { privacyProfile, privacyActivity });
      setMsg({ tone: "ok", text: "Privacy settings saved." });
      await refresh();
    } catch (e: any) {
      setMsg({ tone: "err", text: e?.message || "Update failed" });
    } finally { setBusy(false); }
  };

  return (
    <Card className="max-w-2xl p-6">
      <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-muted-foreground"><Shield size={16} /> Privacy</div>
      <div className="mt-4 space-y-4">
        <label className="flex items-center justify-between rounded-xl border border-border bg-bg-subtle p-4">
          <div>
            <div className="text-sm font-semibold">Profile visibility</div>
            <div className="text-xs text-muted-foreground">Show your profile and stats to other users.</div>
          </div>
          <input type="checkbox" checked={privacyProfile === "public"} onChange={(e) => setPrivacyProfile(e.target.checked ? "public" : "private")} className="h-5 w-5 rounded accent-violet-600" />
        </label>
        <label className="flex items-center justify-between rounded-xl border border-border bg-bg-subtle p-4">
          <div>
            <div className="text-sm font-semibold">Activity visibility</div>
            <div className="text-xs text-muted-foreground">Show your recent activity on your public page.</div>
          </div>
          <input type="checkbox" checked={privacyActivity === "public"} onChange={(e) => setPrivacyActivity(e.target.checked ? "public" : "private")} className="h-5 w-5 rounded accent-violet-600" />
        </label>
        {msg && <div className={classNames("rounded-lg p-2.5 text-xs font-semibold", msg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300")}>{msg.text}</div>}
        <Button onClick={save} disabled={busy}>{busy ? <Spinner /> : "Save privacy settings"}</Button>
      </div>
    </Card>
  );
}

function SecurityTab({ msg, setMsg }: any) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) { setMsg({ tone: "err", text: "New passwords do not match" }); return; }
    setBusy(true); setMsg(null);
    try {
      await api.post("/api/auth/change-password", { currentPassword: current, newPassword: next });
      setMsg({ tone: "ok", text: "Password changed." });
      setCurrent(""); setNext(""); setConfirm("");
    } catch (e: any) {
      setMsg({ tone: "err", text: e?.message || "Change failed" });
    } finally { setBusy(false); }
  };

  return (
    <Card className="max-w-2xl p-6">
      <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-muted-foreground"><Lock size={16} /> Security</div>
      <form onSubmit={save} className="mt-4 space-y-4">
        <div>
          <Label htmlFor="current">Current password</Label>
          <Input id="current" type="password" required value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" className="mt-1.5" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="next">New password</Label>
            <Input id="next" type="password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" className="mt-1.5" />
          </div>
          <div>
            <Label htmlFor="confirm">Confirm new password</Label>
            <Input id="confirm" type="password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" className="mt-1.5" />
          </div>
        </div>
        {msg && <div className={classNames("rounded-lg p-2.5 text-xs font-semibold", msg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300")}>{msg.text}</div>}
        <Button type="submit" disabled={busy}>{busy ? <Spinner /> : "Change password"}</Button>
      </form>
    </Card>
  );
}

function NotificationsTab({ notifications, msg, setMsg, refresh }: any) {
  const [prefs, setPrefs] = useState<any>(notifications ?? {});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (notifications && !prefs.inapp) setPrefs(notifications);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifications]);

  const toggle = (key: string) => (v: boolean) => setPrefs((p: any) => ({ ...p, [key]: v }));

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      await api.put("/api/notifications/preferences", {
        inappEnabled: !!prefs.inapp,
        emailOrderExecuted: !!prefs.emailOrderExecuted,
        emailMarketResolved: !!prefs.emailMarketResolved,
        emailCommentReply: !!prefs.emailCommentReply,
        emailTransferReceived: !!prefs.emailTransferReceived,
        emailAnnouncements: !!prefs.emailAnnouncements,
        emailMarketing: !!prefs.emailMarketing,
      });
      setMsg({ tone: "ok", text: "Notification preferences saved." });
      await refresh();
    } catch (e: any) {
      setMsg({ tone: "err", text: e?.message || "Update failed" });
    } finally { setBusy(false); }
  };

  const rows: { key: string; label: string; hint: string }[] = [
    { key: "inapp", label: "In-app notifications", hint: "Order fills, resolutions, replies" },
    { key: "emailOrderExecuted", label: "Email — order filled", hint: "Sent when a limit order fills" },
    { key: "emailMarketResolved", label: "Email — market resolved", hint: "Sent when a market you hold resolves" },
    { key: "emailCommentReply", label: "Email — comment reply", hint: "Sent when someone replies to you" },
    { key: "emailTransferReceived", label: "Email — transfer received", hint: "Sent when you receive credits" },
    { key: "emailAnnouncements", label: "Email — announcements", hint: "Platform news and policy updates" },
    { key: "emailMarketing", label: "Email — marketing", hint: "Promos, reminders, of course" },
  ];

  return (
    <Card className="max-w-2xl p-6">
      <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-muted-foreground"><Edit3 size={16} /> Notifications</div>
      <div className="mt-4 space-y-2">
        {rows.map((r) => (
          <label key={r.key} className="flex items-center justify-between rounded-xl border border-border bg-bg-subtle p-3.5">
            <div>
              <div className="text-sm font-semibold">{r.label}</div>
              <div className="text-[11px] text-muted-foreground">{r.hint}</div>
            </div>
            <input type="checkbox" checked={!!prefs[r.key]} onChange={(e) => toggle(r.key)(e.target.checked)} className="h-5 w-5 rounded accent-violet-600" />
          </label>
        ))}
      </div>
      {msg && <div className={classNames("mt-4 rounded-lg p-2.5 text-xs font-semibold", msg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300")}>{msg.text}</div>}
      <Button onClick={save} disabled={busy} className="mt-4">{busy ? <Spinner /> : "Save notification preferences"}</Button>
    </Card>
  );
}

function titleCase(s: string) {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
