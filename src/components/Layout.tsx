import { useAuth } from "../lib/auth";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useState } from "react";
import {
  CandlestickChart,
  LayoutDashboard,
  BarChart3,
  Wallet,
  Trophy,
  User,
  Bell,
  Menu,
  X,
  LogOut,
  Shield,
  Newspaper,
  Gift,
} from "lucide-react";
import { classNames, fmtCredits } from "../lib/utils";

const navItems = [
  { to: "/", label: "Markets", icon: CandlestickChart, end: true },
  { to: "/portfolio", label: "Portfolio", icon: Wallet },
  { to: "/leaderboard", label: "Leaderboard", icon: Trophy },
  { to: "/campaigns", label: "Promos", icon: Gift },
  { to: "/notifications", label: "Activity", icon: Bell },
];

export function Layout() {
  const { user, profile, balance, isAdmin, logout, loading } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const signOut = async () => {
    await logout();
    navigate("/");
  };

  const navClass = ({ isActive }: { isActive: boolean }) =>
    classNames(
      "group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all",
      isActive ? "bg-bg-elevated text-foreground ring-1 ring-border" : "text-muted-foreground hover:bg-muted hover:text-foreground"
    );

  return (
    <div className="flex min-h-screen flex-col bg-bg">
      {/* Top bar */}
      <header className="sticky top-0 z-40 border-b border-border bg-bg/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-md shadow-violet-900/40">
              <CandlestickChart size={19} className="text-white" />
            </span>
            <span className="text-xl font-extrabold tracking-tight">Oddly</span>
          </Link>

          <nav className="hidden items-center gap-1 lg:flex">
            {navItems.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={navClass}>
                <n.icon size={17} />
                {n.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            {!loading && user && balance ? (
              <div className="hidden items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 sm:flex">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Credits</span>
                <span className="font-mono-nums text-sm font-bold text-emerald-400">{fmtCredits(balance.available)}</span>
              </div>
            ) : null}
            {!loading && user ? (
              <div className="flex items-center gap-1.5">
                {isAdmin && (
                  <Link to="/admin" title="Admin console" className="flex h-9 items-center gap-1.5 rounded-xl border border-border bg-bg-subtle px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
                    <Shield size={16} />
                    <span className="hidden xl:inline">Admin</span>
                  </Link>
                )}
                <Link to="/profile" title="Profile" className="flex h-9 items-center rounded-xl border border-border bg-bg-subtle px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
                  <User size={16} />
                  <span className="hidden xl:inline">{profile?.username ?? "Profile"}</span>
                </Link>
                <button
                  onClick={signOut}
                  title="Sign out"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-bg-subtle text-muted-foreground hover:bg-destructive/20 hover:text-destructive"
                >
                  <LogOut size={16} />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link to="/login" className="rounded-xl px-3.5 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">Log in</Link>
                <Link to="/register" className="rounded-xl bg-brand px-4 py-2 text-sm font-bold text-brand-fg shadow-md shadow-violet-900/40 hover:brightness-110">Sign up</Link>
              </div>
            )}
            <button className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-bg-subtle text-muted-foreground lg:hidden" onClick={() => setOpen((v) => !v)}>
              {open ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {/* Mobile nav */}
        {open && (
          <div className="border-t border-border bg-bg px-4 pb-4 pt-2 lg:hidden">
            {navItems.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} className={navClass}>
                <n.icon size={18} />
                {n.label}
              </NavLink>
            ))}
            {user && isAdmin && (
              <NavLink to="/admin" onClick={() => setOpen(false)} className={navClass}>
                <Shield size={18} />
                Admin
              </NavLink>
            )}
            {user && (
              <NavLink to="/profile" onClick={() => setOpen(false)} className={navClass}>
                <User size={18} />
                Profile
              </NavLink>
            )}
          </div>
        )}
      </header>

      {/* Main */}
      <main className="relative flex-1">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-grid opacity-60 [mask-image:linear-gradient(to_bottom,black,transparent)]" />
        <div className="relative mx-auto max-w-7xl px-4 py-8 sm:px-6">
          <Outlet />
        </div>
      </main>

      <footer className="relative border-t border-border bg-bg">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-muted-foreground sm:px-6">
          <div className="flex items-center gap-2">
            <Newspaper size={14} />
            <span>Oddly — virtual credits only. No real-money prizes.</span>
          </div>
          <div className="flex items-center gap-4">
            <Link to="/" className="hover:text-foreground">Markets</Link>
            <Link to="/leaderboard" className="hover:text-foreground">Leaderboard</Link>
            <Link to="/portfolio" className="hover:text-foreground">Portfolio</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
