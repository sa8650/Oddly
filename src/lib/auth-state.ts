import { ApiError } from "./api-error";

/**
 * Pure session-state decisions for the frontend auth lifecycle.
 *
 * The rule that matters: a locally held session is dropped ONLY when the
 * server explicitly confirms the session is invalid, expired or revoked
 * (401 SESSION_INVALID / UNAUTHENTICATED, or a 200 /me response with
 * user:null). Temporary network failures, 5xx responses and unexpected API
 * errors are transient: the previous session (if any) is preserved and an
 * error is surfaced with retry instead.
 */

export type AuthStatus = "loading" | "authenticated" | "anonymous" | "expired" | "error";

export interface AuthSnapshot<Me, Wallet> {
  status: AuthStatus;
  me: Me | null;
  wallet: Wallet | null;
  error: string | null;
}

export const initialAuthSnapshot: AuthSnapshot<never, never> = {
  status: "loading",
  me: null,
  wallet: null,
  error: null,
};

export const RETRY_DELAYS_MS = [0, 600, 1500];

export function retryDelayMs(attempt: number): number {
  return RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? 0;
}

const EXPLICIT_INVALID_CODES = new Set(["SESSION_INVALID", "UNAUTHENTICATED"]);

/** True only when the server explicitly confirmed the session is invalid/expired/revoked. */
export function isExplicitInvalidSession(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401 && EXPLICIT_INVALID_CODES.has(err.code);
}

/** True for failures that say nothing about session validity (offline, 5xx, proxy errors). */
export function isTransientAuthError(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 0 || err.status >= 500;
  return true;
}

export function authErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 0) return "Could not reach the server. Your session was not changed — check your connection and retry.";
    if (err.status >= 500) return "The server is having trouble right now. Your session was not changed — please retry in a moment.";
    return err.message;
  }
  return "Could not verify your session right now. Your session was not changed — please retry.";
}

/** A 200 /me response is an explicit statement: user present = signed in, user:null = signed out. */
export function applyMeSuccess<Me, Wallet>(
  prev: AuthSnapshot<Me, Wallet>,
  payload: { user: Me | null; wallet?: Wallet | null }
): AuthSnapshot<Me, Wallet> {
  if (payload.user === null) {
    return { status: "anonymous", me: null, wallet: null, error: null };
  }
  return {
    status: "authenticated",
    me: payload.user,
    // wallet:null from /me means the summary lookup failed server-side; keep
    // the last known wallet rather than blanking balances on a valid session.
    wallet: payload.wallet ?? prev.wallet,
    error: null,
  };
}

/** Failure handling: explicit invalid → drop session; anything else → preserve and report. */
export function applyMeError<Me, Wallet>(prev: AuthSnapshot<Me, Wallet>, err: unknown): AuthSnapshot<Me, Wallet> {
  if (isExplicitInvalidSession(err)) {
    return { status: "expired", me: null, wallet: null, error: null };
  }
  return {
    ...prev,
    status: prev.me ? "authenticated" : "error",
    error: authErrorMessage(err),
  };
}

/** Local sign-out confirmation: only called after the server revoked the session (or said it was already invalid). */
export function applySignedOut<Me, Wallet>(status: AuthStatus): AuthSnapshot<Me, Wallet> {
  return { status, me: null, wallet: null, error: null };
}
