import { type ReactNode, type ButtonHTMLAttributes } from "react";
import { Loader2 } from "lucide-react";
import clsx from "clsx";

export function Button({
  variant = "primary",
  size,
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "yes" | "no" | "ghost" | "outline" | "danger"; size?: "sm"; loading?: boolean }) {
  const v = {
    primary: "btn-primary",
    yes: "btn-yes",
    no: "btn-no",
    ghost: "btn-ghost",
    outline: "btn-outline",
    danger: "btn-danger",
  }[variant];
  return (
    <button className={clsx("btn", v, size === "sm" && "h-7 px-2 text-sm", className)} disabled={loading || rest.disabled} {...rest}>
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Panel({ children, className, title, action }: { children: ReactNode; className?: string; title?: ReactNode; action?: ReactNode }) {
  return (
    <section className={clsx("panel", className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-2 px-3 h-10 border-b border-border">
          <div className="text-md font-semibold text-ink min-w-0">{title}</div>
          {action}
        </header>
      )}
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="label">{label}</span>
      {children}
      {hint && !error && <span className="text-xs text-ink-3">{hint}</span>}
      {error && <span className="text-xs text-no" role="alert">{error}</span>}
    </label>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "success" | "warn"; children: ReactNode }) {
  const cls = {
    info: "border-border-strong text-ink-2",
    error: "border-no/50 text-no bg-no-bg",
    success: "border-yes/50 text-yes bg-yes-bg",
    warn: "border-warn/50 text-warn",
  }[tone];
  return <div role={tone === "error" ? "alert" : "status"} className={clsx("border rounded-xs px-3 py-2 text-base", cls)}>{children}</div>;
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4 gap-2">
      <p className="text-lg font-medium text-ink">{title}</p>
      {body && <p className="text-base text-ink-2 max-w-md">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex items-center justify-center py-10 text-ink-2 gap-2">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> <span>Loading</span>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "OPEN" || status === "FILLED"
      ? "text-yes border-yes/40"
      : status === "RESOLVED"
        ? "text-ink border-border-strong"
        : status === "CANCELLED" || status === "DISPUTED" || status === "EXPIRED"
          ? "text-no border-no/40"
          : status === "PENDING_APPROVAL" || status === "PENDING_RESOLUTION" || status === "PARTIAL" || status === "PAUSED"
            ? "text-warn border-warn/40"
            : "text-ink-2 border-border-strong";
  return <span className={clsx("inline-flex items-center h-5 px-1.5 rounded-xs border text-xs font-medium", tone)}>{labelFor(status)}</span>;
}

import { STATUS_LABEL } from "./format";
function labelFor(s: string) {
  return STATUS_LABEL[s] ?? s.replace(/_/g, " ").toLowerCase();
}

export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { id: T; label: string }[]; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-border no-scrollbar">
      {items.map((it) => (
        <button
          key={it.id}
          role="tab"
          aria-selected={value === it.id}
          onClick={() => onChange(it.id)}
          className={clsx(
            "h-9 px-3 text-md whitespace-nowrap border-b-2 -mb-px transition-colors",
            value === it.id ? "border-ink text-ink font-semibold" : "border-transparent text-ink-2 hover:text-ink"
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
