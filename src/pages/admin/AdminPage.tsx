import { useState } from "react";
import { Badge, PageHeader, Tabs } from "../../components/ui";
import { OverviewTab } from "./OverviewTab";
import { UsersTab } from "./UsersTab";
import { MarketsTab } from "./MarketsTab";
import { CreditsTab } from "./CreditsTab";
import { CategoriesTab } from "./CategoriesTab";
import { SettingsTab } from "./SettingsTab";
import { AuditTab } from "./AuditTab";
import { Shield, Users, BarChart3, Wallet, Layers, Settings, ScrollText } from "lucide-react";

type Tab = "overview" | "users" | "markets" | "credits" | "categories" | "settings" | "audit";

export function AdminPage() {
  const [tab, setTab] = useState<Tab>("overview");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin console"
        subtitle="Virtual-credit operations. No real-money actions are possible from this console."
        actions={<Badge tone="brand"><Shield size={11} /> Administrator</Badge>}
      />

      <Tabs
        tabs={[
          { id: "overview", label: <span className="flex items-center gap-1.5"><BarChart3 size={14} /> Overview</span> },
          { id: "users", label: <span className="flex items-center gap-1.5"><Users size={14} /> Users</span> },
          { id: "markets", label: <span className="flex items-center gap-1.5"><BarChart3 size={14} /> Markets</span> },
          { id: "credits", label: <span className="flex items-center gap-1.5"><Wallet size={14} /> Credits</span> },
          { id: "categories", label: <span className="flex items-center gap-1.5"><Layers size={14} /> Categories</span> },
          { id: "settings", label: <span className="flex items-center gap-1.5"><Settings size={14} /> Settings</span> },
          { id: "audit", label: <span className="flex items-center gap-1.5"><ScrollText size={14} /> Audit</span> },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "overview" && <OverviewTab />}
      {tab === "users" && <UsersTab />}
      {tab === "markets" && <MarketsTab />}
      {tab === "credits" && <CreditsTab />}
      {tab === "categories" && <CategoriesTab />}
      {tab === "settings" && <SettingsTab />}
      {tab === "audit" && <AuditTab />}
    </div>
  );
}
