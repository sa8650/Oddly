import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { Monitor, Moon, Sun, X } from "lucide-react";
import { useAuth } from "./lib/auth";
import { useSiteSettings } from "./lib/settings";
import { useTheme, type ThemePreference } from "./lib/theme";
import { Markets } from "./pages/Markets";
import { MarketDetail } from "./pages/MarketDetail";
import { AuthPage } from "./pages/Auth";
import { Portfolio } from "./pages/Portfolio";
import { Account } from "./pages/Account";
import { Notifications } from "./pages/Notifications";
import { Admin } from "./pages/Admin";
import { AdminSetup } from "./pages/AdminSetup";
import { PublicProfile } from "./pages/PublicProfile";
import { Legal } from "./pages/Legal";
import { Payments } from "./pages/Payments";
import { Maintenance } from "./pages/Maintenance";
import { EmptyState, Button } from "./lib/ui";

export default function App() {
  const { settings, loading: settingsLoading } = useSiteSettings();
  const { me, loading } = useAuth();
  const location = useLocation();
  if (settingsLoading || loading) return <div className="min-h-full" />;
  const onSetupPage = location.pathname === "/admin/setup";
  if (settings?.maintenanceMode && !me?.adminRole && !onSetupPage) return <Maintenance />;

  return (
    <div className="min-h-full flex flex-col">
      <TopBar />
      <AuthErrorBanner />
      <AnnouncementBar />
      <main className="flex-1 w-full max-w-app mx-auto px-3 sm:px-4 py-4">
        <Routes location={location}>
          <Route path="/" element={<Markets />} />
          <Route path="/markets/:slug" element={<MarketDetail />} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/verify" element={<AuthPage mode="verify" />} />
          <Route path="/forgot" element={<AuthPage mode="forgot" />} />
          <Route path="/reset" element={<AuthPage mode="reset" />} />
          <Route path="/users/:publicId" element={<PublicProfile />} />
          <Route path="/portfolio" element={<RequireAuth><Portfolio /></RequireAuth>} />
          <Route path="/notifications" element={<RequireAuth><Notifications /></RequireAuth>} />
          <Route path="/account" element={<RequireAuth><Account /></RequireAuth>} />
          <Route path="/payments" element={<RequireAuth><Payments /></RequireAuth>} />
          <Route path="/admin/setup" element={<AdminSetup />} />
          <Route path="/admin/*" element={<RequireAdmin><Admin /></RequireAdmin>} />
          <Route path="/terms" element={<Legal kind="terms" />} />
          <Route path="/privacy" element={<Legal kind="privacy" />} />
          <Route path="/rules" element={<Legal kind="rules" />} />
          <Route path="*" element={<EmptyState title="Page not found" action={<Link to="/" className="btn btn-outline">Go to markets</Link>} />} />
        </Routes>
      </main>
      <Footer />
    </div>
  );
}

function AuthErrorBanner() {
  const { error, status, retry } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!error || status === "loading") return null;
  return (
    <div className="border-b border-warn/40 bg-warn/10" role="alert">
      <div className="max-w-app mx-auto px-3 sm:px-4 py-1.5 flex items-center gap-3 text-sm text-warn">
        <p className="flex-1">{error}</p>
        <Button
          variant="outline"
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await retry();
            } finally {
              setBusy(false);
            }
          }}
        >
          Retry
        </Button>
      </div>
    </div>
  );
}

function AuthCheckFailed() {
  const { error, retry } = useAuth();
  const [busy, setBusy] = useState(false);
  return (
    <div className="max-w-md mx-auto w-full flex flex-col gap-3 pt-6">
      <EmptyState
        title="Could not verify your session"
        body={error ?? "The server could not be reached. Your session was not changed."}
        action={
          <Button
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await retry();
              } finally {
                setBusy(false);
              }
            }}
          >
            Retry
          </Button>
        }
      />
    </div>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { me, loading, status, sessionExpired } = useAuth();
  const { settings } = useSiteSettings();
  const location = useLocation();
  if (loading) return null;
  // Transient check failure: never redirect (that would feel like a lost session).
  if (status === "error") return <AuthCheckFailed />;
  if (!me) {
    const reason = sessionExpired ? "&reason=expired" : "";
    return <AuthRedirect to={`/login?next=${encodeURIComponent(location.pathname)}${reason}`} />;
  }
  // Only bounce unverified users to /verify while the platform setting requires it.
  // When verification is off, signed-in users keep full access.
  if (settings?.emailVerificationRequired && !me.emailVerified) {
    return <AuthRedirect to={`/verify?email=${encodeURIComponent(me.email)}`} />;
  }
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { me, loading, status, sessionExpired } = useAuth();
  if (loading) return null;
  if (status === "error") return <AuthCheckFailed />;
  if (!me) return <AuthRedirect to={sessionExpired ? "/login?next=/admin&reason=expired" : "/login?next=/admin"} />;
  if (!me.adminRole) {
    return (
      <EmptyState
        title="Administrator access required"
        body={`Signed in as ${me.email}, which has no administrator role. If you are setting up Oddly for the first time, use the one-time setup page instead.`}
        action={
          <div className="flex gap-2">
            <Link to="/admin/setup" className="btn btn-outline">Admin setup</Link>
            <Link to="/" className="btn btn-primary">Go to markets</Link>
          </div>
        }
      />
    );
  }
  return <>{children}</>;
}

function AuthRedirect({ to }: { to: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate(to, { replace: true });
  }, [navigate, to]);
  return null;
}

function AnnouncementBar() {
  const { settings } = useSiteSettings();
  const [dismissed, setDismissed] = useState(false);
  const text = settings?.announcement?.trim();
  if (!text || dismissed) return null;
  return (
    <div className="border-b border-border bg-hover">
      <div className="max-w-app mx-auto px-3 sm:px-4 py-1.5 flex items-center gap-3 text-sm text-ink-2">
        <p className="flex-1 text-center">{text}</p>
        <button
          type="button"
          aria-label="Dismiss announcement"
          onClick={() => setDismissed(true)}
          className="text-ink-3 hover:text-ink shrink-0"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

const THEME_CYCLE: ThemePreference[] = ["light", "dark", "system"];
const THEME_LABELS: Record<ThemePreference, string> = { light: "Light", dark: "Dark", system: "System" };

function ThemeButton() {
  const { preference, resolved, setPreference } = useTheme();
  const Icon = preference === "system" ? Monitor : resolved === "light" ? Sun : Moon;
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(preference) + 1) % THEME_CYCLE.length];
  return (
    <button
      type="button"
      className="btn btn-ghost !px-2"
      aria-label={`Appearance: ${THEME_LABELS[preference]}. Activate for ${THEME_LABELS[next]}.`}
      title={`Appearance: ${THEME_LABELS[preference]} (click for ${THEME_LABELS[next]})`}
      onClick={() => setPreference(next)}
    >
      <Icon className="h-4 w-4" aria-hidden />
      <span className="hidden md:inline text-sm">{THEME_LABELS[preference]}</span>
    </button>
  );
}

function TopBar() {
  const { me, wallet, signOut } = useAuth();
  const { settings } = useSiteSettings();
  const navigate = useNavigate();
  const siteName = settings?.siteName?.trim() || "Oddly";
  const nav = [
    { to: "/", label: "Markets" },
    ...(me ? [{ to: "/portfolio", label: "Portfolio" }] : []),
    ...(me ? [{ to: "/notifications", label: "Notifications" }] : []),
    ...(me?.adminRole ? [{ to: "/admin", label: "Admin" }] : []),
  ];
  return (
    <header className="border-b border-border bg-bg sticky top-0 z-30">
      <div className="max-w-app mx-auto px-3 sm:px-4 h-12 flex items-center gap-4">
        <Link to="/" className="font-semibold text-lg text-ink tracking-tight shrink-0 inline-flex items-center gap-2" aria-label={`${siteName} markets`}>
          {settings?.siteLogoUrl ? <img src={settings.siteLogoUrl} alt="" className="h-6 w-6 rounded-xs object-contain" /> : null}
          {siteName}
        </Link>
        <nav aria-label="Primary" className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === "/"}
              className={({ isActive }) =>
                `h-8 px-2.5 inline-flex items-center rounded-xs text-md whitespace-nowrap ${isActive ? "text-ink bg-hover" : "text-ink-2 hover:text-ink"}`
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 shrink-0">
          <ThemeButton />
          {me ? (
            <>
              <span className="hidden sm:inline text-base text-ink-2 tabular">
                Available <span className="text-ink font-medium">{((wallet?.availableUnits ?? 0) / 100).toFixed(2)}</span> Credits
              </span>
              <NavLink to="/account" className="h-8 px-2.5 inline-flex items-center rounded-xs text-md text-ink-2 hover:text-ink hover:bg-hover">
                {me.username ?? `User ${me.publicId}`}
              </NavLink>
              <Button
                variant="ghost"
                onClick={async () => {
                  // Only leave the session when the server confirmed sign-out;
                  // on transient failure signOut returns false and the banner explains.
                  if (await signOut()) navigate("/");
                }}
              >
                Log out
              </Button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-ghost">Log in</Link>
              <Link to="/register" className="btn btn-primary">Sign up</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

function Footer() {
  const { settings } = useSiteSettings();
  const siteName = settings?.siteName?.trim() || "Oddly";
  return (
    <footer className="border-t border-border">
      <div className="max-w-app mx-auto px-3 sm:px-4 py-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3">
        <Link to="/terms" className="hover:text-ink-2">Terms</Link>
        <Link to="/privacy" className="hover:text-ink-2">Privacy</Link>
        <Link to="/rules" className="hover:text-ink-2">Market rules</Link>
        <span className="ml-auto">{siteName} — Credits are platform units with no cash value.</span>
      </div>
    </footer>
  );
}
