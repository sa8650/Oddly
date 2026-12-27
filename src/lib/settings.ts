import { useEffect, useState } from "react";
import { api } from "./api";

export interface PublicSettings {
  siteName: string;
  maintenanceMode: boolean;
  registrationEnabled: boolean;
  transfersEnabled: boolean;
  emailVerificationRequired: boolean;
  signupRewardEnabled: boolean;
  signupRewardCredits: number;
  commentsEnabled: boolean;
  paymentOperationsEnabled: boolean;
  defaultTheme: "light" | "dark" | "system";
  brandAccentColor: string;
  siteLogoUrl: string;
  announcement: string;
}

let cached: { settings: PublicSettings | null } | null = null;
let inflight: Promise<PublicSettings | null> | null = null;

export function useSiteSettings() {
  const [state, setState] = useState<{ settings: PublicSettings | null; loading: boolean }>({
    settings: cached?.settings ?? null,
    loading: cached === null,
  });
  useEffect(() => {
    if (cached) return;
    inflight ??= api<{ settings: PublicSettings }>("/api/settings/public", { method: "GET" })
      .then((r) => r.settings)
      .catch(() => null);
    inflight.then((s) => {
      cached = { settings: s };
      setState({ settings: s, loading: false });
    });
  }, []);
  return { settings: state.settings, loading: state.loading };
}
