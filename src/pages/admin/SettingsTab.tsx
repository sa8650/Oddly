import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Badge, Button, Card, Spinner } from "../../components/ui";
import { Power, Save, AlertTriangle } from "lucide-react";

const SETTING_META: Record<string, { label: string; hint: string; type: "bool" | "number" | "text"; max?: number; min?: number }> = {
  maintenance_mode: { label: "Maintenance mode", hint: "Block all non-admin users", type: "bool" },
  registration_enabled: { label: "Registration enabled", hint: "Allow new signups", type: "bool" },
  signup_credits_enabled: { label: "Signup credits", hint: "Grant credits on signup", type: "bool" },
  default_signup_credits: { label: "Default signup credits", hint: "Amount granted on signup", type: "number", min: 0, max: 1_000_000 },
  max_promo_credits: { label: "Max promo credits", hint: "Cap on promotional credits", type: "number", min: 0, max: 1_000_000 },
  transfers_enabled: { label: "User-to-user transfers", hint: "Enable peer transfers (disabled by default pending legal approval)", type: "bool" },
  transfer_max_amount: { label: "Transfer max amount", hint: "Max per single transfer", type: "number", min: 1, max: 10_000_000 },
  transfer_fee_bps: { label: "Transfer fee (bps)", hint: "0 = no fee", type: "number", min: 0, max: 1000 },
  market_fee_bps: { label: "Market fee (bps)", hint: "0 = no fee", type: "number", min: 0, max: 1000 },
  site_name: { label: "Site name", hint: "Shown in the top bar", type: "text" },
  default_liquidity_credits: { label: "Default liquidity (credits)", hint: "Seed per new market", type: "number", min: 1000, max: 1_000_000_000 },
  min_age: { label: "Minimum age", hint: "Minimum account age in years", type: "number", min: 13, max: 100 },
  allowed_countries: { label: "Allowed countries (comma separated)", hint: "Blank = all countries", type: "text" },
  compliance_config: { label: "Compliance config (JSON)", hint: "Free-form config string", type: "text" },
  compliance_auto_publish_restricted: { label: "Auto-publish restricted markets", hint: "Publish restricted markets without approval (disabled by default)", type: "bool" },
};
const ORDER = ["maintenance_mode", "registration_enabled", "signup_credits_enabled", "default_signup_credits", "max_promo_credits", "transfers_enabled", "transfer_max_amount", "transfer_fee_bps", "market_fee_bps", "site_name", "default_liquidity_credits", "min_age", "allowed_countries", "compliance_config", "compliance_auto_publish_restricted"];

export function SettingsTab() {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    const d = await api.get<{ settings: Record<string, string> }>("/api/admin/settings").catch(() => ({ settings: {} }));
    setSettings(d.settings || {});
    setDrafts(d.settings || {});
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const save = async (key: string) => {
    setSaving(key); setMsg(null);
    try {
      await api.put("/api/admin/settings", { key, value: drafts[key] ?? "" });
      setMsg({ tone: "ok", text: `${key} saved.` });
      await load();
    } catch (e: any) {
      setMsg({ tone: "err", text: e?.message || "Save failed" });
    } finally { setSaving(null); }
  };

  if (loading) return <div className="flex justify-center py-16"><Spinner /></div>;

  const isBool = (s: string | undefined) => s === "true" || s === "1" || s === "yes";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Platform settings</h3>
        <Badge tone="brand">Whitelisted only</Badge>
      </div>

      {msg && <div className={`rounded-xl p-3 text-sm font-semibold ${msg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{msg.text}</div>}

      <div className="space-y-2">
        {ORDER.map((key) => {
          const meta = SETTING_META[key];
          if (!meta) return null;
          const val = drafts[key] ?? "";
          return (
            <Card key={key} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold">{meta.label}</div>
                  <div className="text-[11px] text-muted-foreground">{meta.hint}</div>
                </div>
                <div className="flex items-center gap-2">
                  {meta.type === "bool" ? (
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={isBool(val)} onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.checked ? "true" : "false" }))} className="h-5 w-5 rounded accent-violet-600" />
                      <span className="text-xs text-muted-foreground">{isBool(val) ? "Enabled" : "Disabled"}</span>
                    </label>
                  ) : meta.type === "number" ? (
                    <input type="number" value={val} min={meta.min} max={meta.max} onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))} className="h-10 w-36 rounded-xl border border-border bg-bg-inset px-3 font-mono-nums text-sm" />
                  ) : (
                    <input type="text" value={val} onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))} className="h-10 w-56 rounded-xl border border-border bg-bg-inset px-3 text-sm" />
                  )}
                  <Button size="sm" disabled={saving === key} onClick={() => save(key)}><Save size={14} /> {saving === key ? "Saving…" : "Save"}</Button>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
        <div className="flex items-start gap-2">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <div>
            <div className="font-bold uppercase tracking-wider">Legal note</div>
            <p className="mt-1 leading-relaxed text-amber-200/80">
              User-to-user transfers and any future payment functionality must remain disabled until legal approval is granted by a qualified attorney. Every change here is audit-logged.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
