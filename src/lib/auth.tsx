import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError } from "./api";
import type { MeData } from "./types";

interface AuthContextValue {
  loading: boolean;
  user: MeData["user"] | null;
  profile: MeData["profile"] | null;
  balance: MeData["balance"] | null;
  notifications: MeData["notifications"] | null;
  role: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  isAdmin: boolean;
  isModerator: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<MeData["user"] | null>(null);
  const [profile, setProfile] = useState<MeData["profile"] | null>(null);
  const [balance, setBalance] = useState<MeData["balance"] | null>(null);
  const [notifications, setNotifications] = useState<MeData["notifications"] | null>(null);
  const [role, setRole] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const me = await api.get<MeData>("/api/auth/me");
      setUser(me.user);
      setProfile(me.profile);
      setBalance(me.balance);
      setNotifications(me.notifications);
      setRole(me.role ?? null);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 0)) {
        setUser(null); setProfile(null); setBalance(null); setNotifications(null); setRole(null);
      } else {
        setUser(null); setProfile(null); setBalance(null); setNotifications(null); setRole(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    try { await api.post("/api/auth/logout"); } catch { /* ignore */ }
    setUser(null); setProfile(null); setBalance(null); setNotifications(null); setRole(null);
  }, []);

  const isAdmin = role === "super_admin" || role === "admin";
  const isModerator = role === "super_admin" || role === "admin" || role === "moderator";

  const value = useMemo<AuthContextValue>(() => ({
    loading, user, profile, balance, notifications, role, refresh, logout, isAdmin, isModerator,
  }), [loading, user, profile, balance, notifications, role, refresh, logout, isAdmin, isModerator]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
