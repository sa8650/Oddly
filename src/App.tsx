import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useEffect } from "react";
import { useAuth } from "./lib/auth";
import { useSiteSettings } from "./lib/settings";
import { Markets } from "./pages/Markets";
import { MarketDetail } from "./pages/MarketDetail";
import { AuthPage } from "./pages/Auth";
import { Portfolio } from "./pages/Portfolio";
import { Account } from "./pages/Account";
import { Notifications } from "./pages/Notifications";
import { Admin } from "./pages/Admin";
import { Legal } from "./pages/Legal";
import { Payments } from "./pages/Payments";
import { Maintenance } from "./pages/Maintenance";
import { EmptyState, Button } from "./lib/ui";

export default function App() {
  const { settings, loading: settingsLoading } = useSiteSettings();
  const { me, loading } = useAuth();
  const location = useLocation();
  if (settingsLoading || loading) return <div className="min-h-full" />;
  if (settings?.maintenanceMode && !me?.adminRole) return <Maintenance />;

  return (
    <div className="min-h-full flex flex-col">
      <TopBar />
      <main className="flex-1 w-full max-w-app mx-auto px-3 sm:px-4 py-4">
        <Routes location={location}>
          <Route path="/" element={<Markets />} />
          <Route path="/markets/:slug" element={<MarketDetail />} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/verify" element={<AuthPage mode="verify" />} />
          <Route path="/forgot" element={<AuthPage mode="forgot" />} />
          <Route path="/reset" element={<AuthPage mode="reset" />} />
          <Route path="/portfolio" element={<RequireAuth><Portfolio /></RequireAuth>} />
          <Route path="/notifications" element={<RequireAuth><Notifications /></RequireAuth>} />
          <Route path="/account" element={<RequireAuth><Account /></RequireAuth>} />
          <Route path="/payments" element={<RequireAuth><Payments /></RequireAuth>} />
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

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  const location = useLocation();
  if (!me) return <AuthRedirect to={`/login?next=${encodeURIComponent(location.pathname)}`} />;
  if (!me.emailVerified) return <AuthRedirect to="/verify" />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return null;
  if (!me) return <AuthRedirect to="/login?next=/admin" />;
  if (!me.adminRole) return <EmptyState title="Administrator access required" body="Your account does not have an administrator role." />;
  return <>{children}</>;
}

function AuthRedirect({ to }: { to: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate(to, { replace: true });
  }, [navigate, to]);
  return null;
}

function TopBar() {
  const { me, wallet, signOut } = useAuth();
  const navigate = useNavigate();
  const nav = [
    { to: "/", label: "Markets" },
    ...(me ? [{ to: "/portfolio", label: "Portfolio" }] : []),
    ...(me ? [{ to: "/notifications", label: "Notifications" }] : []),
    ...(me?.adminRole ? [{ to: "/admin", label: "Admin" }] : []),
  ];
  return (
    <header className="border-b border-border bg-bg sticky top-0 z-30">
      <div className="max-w-app mx-auto px-3 sm:px-4 h-12 flex items-center gap-4">
        <Link to="/" className="font-semibold text-lg text-ink tracking-tight shrink-0" aria-label="Oddly markets">
          Oddly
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
                  await signOut();
                  navigate("/");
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
  return (
    <footer className="border-t border-border">
      <div className="max-w-app mx-auto px-3 sm:px-4 py-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3">
        <Link to="/terms" className="hover:text-ink-2">Terms</Link>
        <Link to="/privacy" className="hover:text-ink-2">Privacy</Link>
        <Link to="/rules" className="hover:text-ink-2">Market rules</Link>
        <span className="ml-auto">Credits are platform units with no cash value.</span>
      </div>
    </footer>
  );
}

