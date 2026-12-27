import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";

export interface Me {
  publicId: string;
  email: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  emailVerified: boolean;
  status: string;
  tradingRestricted: boolean;
  transfersRestricted: boolean;
  adminRole: "superadmin" | "admin" | "moderator" | null;
  adminPermissions: string[];
}

export interface WalletSummary {
  availableUnits: number;
  reservedUnits: number;
  totalReceivedUnits: number;
  totalSpentUnits: number;
  transfersEnabled: boolean;
  transferMinCredits: number;
  transferMaxCredits: number;
  paymentOperationsEnabled: boolean;
}

interface AuthState {
  me: Me | null;
  wallet: WalletSummary | null;
  loading: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({ me: null, wallet: null, loading: true, refresh: async () => {}, signOut: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ user: Me | null; wallet?: WalletSummary }>("/api/auth/me", { method: "GET" });
      setMe(data.user);
      setWallet(data.wallet ?? null);
    } catch {
      setMe(null);
      setWallet(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
    setMe(null);
    setWallet(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return <AuthContext.Provider value={{ me, wallet, loading, refresh, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
