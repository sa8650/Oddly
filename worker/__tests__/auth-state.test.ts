import { ApiError } from "../../src/lib/api-error";
import {
  applyMeError,
  applyMeSuccess,
  applySignedOut,
  authErrorMessage,
  initialAuthSnapshot,
  isExplicitInvalidSession,
  isTransientAuthError,
  retryDelayMs,
  type AuthSnapshot,
} from "../../src/lib/auth-state";

let passed = 0;
let failed = 0;
function check(cond: unknown, msg: string, detail?: unknown) {
  if (cond) {
    passed++;
    console.log("  ok  ", msg);
  } else {
    failed++;
    console.log("  FAIL", msg, detail !== undefined ? JSON.stringify(detail).slice(0, 300) : "");
  }
}

type Me = { publicId: string; email: string };
type Wallet = { availableUnits: number };
const me: Me = { publicId: "12345678", email: "admin@test.local" };
const wallet: Wallet = { availableUnits: 500 };
const signedIn: AuthSnapshot<Me, Wallet> = { status: "authenticated", me, wallet, error: null };
const asSnap = (s: AuthSnapshot<Me, Wallet>) => s;

function main() {
  console.log("== Session preservation rules");
  check(initialAuthSnapshot.status === "loading", "initial snapshot is loading");

  const okUser = applyMeSuccess(signedIn, { user: me, wallet });
  check(okUser.status === "authenticated" && okUser.me === me && okUser.wallet === wallet && okUser.error === null, "200 with user -> authenticated");

  const nullWallet = applyMeSuccess(signedIn, { user: me, wallet: null });
  check(nullWallet.status === "authenticated" && nullWallet.wallet === wallet, "200 with user but wallet:null keeps last known wallet (valid session not blanked)");

  const anon = applyMeSuccess(signedIn, { user: null });
  check(anon.status === "anonymous" && anon.me === null && anon.wallet === null, "200 user:null is explicit server confirmation -> session cleared");

  const network = new ApiError(0, "NETWORK", "Failed to fetch");
  check(isTransientAuthError(network) && !isExplicitInvalidSession(network), "network failure classified transient, not invalid");
  const afterNetwork = asSnap(applyMeError(signedIn, network));
  check(afterNetwork.status === "authenticated" && afterNetwork.me === me && afterNetwork.wallet === wallet && !!afterNetwork.error, "network failure preserves signed-in session and wallet, surfaces error");
  check(/not changed/.test(afterNetwork.error ?? ""), "network error message reassures session unchanged", afterNetwork.error);

  const five00 = new ApiError(500, "INTERNAL", "boom");
  const after500 = asSnap(applyMeError(signedIn, five00));
  check(after500.status === "authenticated" && after500.me === me && !!after500.error, "500 preserves signed-in session");
  check(isTransientAuthError(five00), "500 classified transient");

  const coldStartFail = applyMeError<Me, Wallet>({ status: "loading", me: null, wallet: null, error: null }, network);
  check(coldStartFail.status === "error" && coldStartFail.me === null, "initial-load network failure -> error state (guards show retry, no redirect)");

  const expired = new ApiError(401, "SESSION_INVALID", "Your session has expired or was revoked. Sign in again.");
  check(isExplicitInvalidSession(expired) && !isTransientAuthError(expired), "401 SESSION_INVALID classified explicit-invalid");
  const afterExpired = asSnap(applyMeError(signedIn, expired));
  check(afterExpired.status === "expired" && afterExpired.me === null && afterExpired.wallet === null, "401 SESSION_INVALID clears session -> expired");

  const unauth = new ApiError(401, "UNAUTHENTICATED", "Sign in to continue.");
  check(asSnap(applyMeError(signedIn, unauth)).status === "expired", "401 UNAUTHENTICATED also clears session");

  const forbidden = new ApiError(403, "FORBIDDEN", "Administrator access required.");
  const after403 = asSnap(applyMeError(signedIn, forbidden));
  check(after403.status === "authenticated" && after403.me === me, "403 (not session-invalid) preserves session");

  const badRequest = new ApiError(400, "VALIDATION", "nope");
  check(asSnap(applyMeError(signedIn, badRequest)).me === me, "400 preserves session");

  check(authErrorMessage(network).includes("Could not reach"), "network message is actionable", authErrorMessage(network));
  check(authErrorMessage(five00).includes("server is having trouble"), "5xx message is actionable", authErrorMessage(five00));
  check(authErrorMessage(expired) === expired.message, "explicit-invalid message passed through");

  check(retryDelayMs(0) === 0 && retryDelayMs(1) >= 0 && retryDelayMs(99) === retryDelayMs(2), "retry backoff is clamped");

  const signedOut = applySignedOut<Me, Wallet>("anonymous");
  check(signedOut.status === "anonymous" && signedOut.me === null && signedOut.error === null, "confirmed sign-out clears to anonymous");

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
