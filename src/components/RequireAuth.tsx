import type { ReactNode } from "react";
import { useAuth } from "../lib/auth";
import { Navigate, Outlet } from "react-router-dom";
import { Loader2 } from "lucide-react";

export function RouteLoader() {
  return (
    <div className="flex h-[40vh] items-center justify-center">
      <Loader2 className="animate-spin text-muted-foreground" size={28} />
    </div>
  );
}

export function RequireAuth({ children }: { children?: ReactNode }) {
  const { loading, user } = useAuth();
  if (loading) return <RouteLoader />;
  if (!user) return <Navigate to="/login" replace state={{ from: window.location.pathname }} />;
  return children ? <>{children}</> : <Outlet />;
}

export function RequireAdmin({ children }: { children?: ReactNode }) {
  const { loading, user, isAdmin } = useAuth();
  if (loading) return <RouteLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (!isAdmin) return <Navigate to="/" replace />;
  return children ? <>{children}</> : <Outlet />;
}

export function RequireModerator({ children }: { children?: ReactNode }) {
  const { loading, user, isModerator } = useAuth();
  if (loading) return <RouteLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (!isModerator) return <Navigate to="/" replace />;
  return children ? <>{children}</> : <Outlet />;
}
