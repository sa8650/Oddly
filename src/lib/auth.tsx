import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import {
  applyMeError,
  applyMeSuccess,
  applySignedOut,
  authErrorMessage,
  initialAuthSnapshot,
  isExplicitInvalidSession,
  retryDelayMs,
  type AuthSnapshot,
  type AuthStatus,
} from "./auth-state";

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
  /** True only during the very first session check. */
  loading: boolean;
  status: AuthStatus;
  /** Transient session-check error (network/5xx). The held session, if any, is preserved. */
  error: string | null;
  /** True after the server explicitly confirmed the session expired/was revoked. */
  sessionExpired: boolean;
  refresh: (opts?: { retries?: number }) => Promise<void>;
  retry: () => Promise<void>;
  /** Returns true when signed out locally (server confirmed). On transient failure the session is kept. */
  signOut: () => Promise<boolean>;
}

const defaultState: AuthState = {
  me: null,
  wallet: null,
  loading: true,
  status: "loading",
  error: null,
  sessionExpired: false,
  refresh: async () => {},
  retry: async () => {},
  signOut: async () => false,
};

const AuthContext = createContext<AuthState>(defaultState);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function AuthProvider({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<AuthSnapshot<Me, WalletSummary>>(initialAuthSnapshot as AuthSnapshot<Me, WalletSummary>);
  const inFlight = useRef<Promise<void> | null>(null);

  const refresh = useCallback((opts?: { retries?: number }) => {
    if (inFlight.current) return inFlight.current;
    const retries = opts?.retries ?? 2;
    const run = async () => {
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const data = await api<{ user: Me | null; wallet?: WalletSummary | null }>("/api/auth/me", { method: "GET" });
          setSnap((prev) => applyMeSuccess(prev, data));
          return;
        } catch (e) {
          if (isExplicitInvalidSession(e)) {
            // Server explicitly confirmed invalid/expired/revoked — the only
            // failure path (besides a 200 user:null) that drops the session.
            setSnap((prev) => applyMeError(prev, e));
            return;
          }
          if (attempt < retries) {
            await sleep(retryDelayMs(attempt + 1));
            continue;
          }
          // Transient (offline / 5xx / unexpected): preserve any held session.
          setSnap((prev) => applyMeError(prev, e));
        }
      }
    };
    inFlight.current = run().finally(() => {
      inFlight.current = null;
    });
    return inFlight.current;
  }, []);

  const retry = useCallback(() => refresh({ retries: 2 }), [refresh]);

  const signOut = useCallback(async (): Promise<boolean> => {
    try {
      await api("/api/auth/logout", { method: "POST", body: {} });
      setSnap(applySignedOut("anonymous"));
      return true;
    } catch (e) {
      if (isExplicitInvalidSession(e)) {
        setSnap(applySignedOut("expired"));
        return true;
      }
      // Could not confirm revocation (offline/5xx): keep the session and say so.
      setSnap((prev) => ({ ...prev, error: `Sign-out was not confirmed by the server. ${authErrorMessage(e)}` }));
      return false;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value: AuthState = {
    me: snap.me,
    wallet: snap.wallet,
    loading: snap.status === "loading",
    status: snap.status,
    error: snap.error,
    sessionExpired: snap.status === "expired",
    refresh,
    retry,
    signOut,
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
