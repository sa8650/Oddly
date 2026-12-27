import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes, SelectHTMLAttributes } from "react";
import { RefreshCw } from "lucide-react";
import { classNames } from "../lib/utils";

// ── Button ────────────────────────────────────────────────────────────────────
type ButtonVariant = "primary" | "secondary" | "outline" | "danger" | "ghost" | "yes" | "no";
type ButtonSize = "sm" | "md" | "lg";

const btnVariants: Record<ButtonVariant, string> = {
  primary: "bg-brand text-brand-fg hover:brightness-110 border border-transparent",
  secondary: "bg-bg-subtle text-foreground hover:bg-muted border border-border",
  outline: "bg-transparent text-foreground hover:bg-muted border border-border",
  danger: "bg-destructive text-destructive-foreground hover:brightness-110 border border-transparent",
  ghost: "bg-transparent text-foreground hover:bg-muted border border-transparent",
  yes: "bg-yes text-yes-fg hover:brightness-110 border border-transparent",
  no: "bg-no text-no-fg hover:brightness-110 border border-transparent",
};

const btnSizes: Record<ButtonSize, string> = {
  sm: "h-9 px-3 text-sm gap-1.5",
  md: "h-10 px-4 text-sm gap-2",
  lg: "h-12 px-6 text-base gap-2",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({ variant = "primary", size = "md", className, ...props }: ButtonProps) {
  return (
    <button
      className={classNames(
        "inline-flex items-center justify-center rounded-xl font-semibold transition-all shrink-0 disabled:opacity-50",
        btnVariants[variant],
        btnSizes[size],
        className
      )}
      {...props}
    />
  );
}

// ── Card ──────────────────────────────────────────────────────────────────────
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={classNames("rounded-2xl border border-border bg-card text-card-foreground shadow-lg shadow-black/20", className)}>
      {children}
    </div>
  );
}

// ── Badge ─────────────────────────────────────────────────────────────────────
export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "success" | "danger" | "warning" | "brand" | "yes" | "no"; className?: string }) {
  const tones: Record<string, string> = {
    neutral: "bg-muted text-muted-foreground border-border",
    success: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    danger: "bg-rose-500/15 text-rose-400 border-rose-500/30",
    warning: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    brand: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    yes: "bg-yes/15 text-yes border-yes/30",
    no: "bg-no/15 text-no border-no/30",
  };
  return (
    <span className={classNames("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold", tones[tone], className)}>
      {children}
    </span>
  );
}

// ── Field / Input ─────────────────────────────────────────────────────────────
export function Label({ children, htmlFor, className }: { children: ReactNode; htmlFor?: string; className?: string }) {
  return <label htmlFor={htmlFor} className={classNames("block text-xs font-semibold uppercase tracking-wide text-muted-foreground", className)}>{children}</label>;
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {}

export function Input({ className, ...props }: InputProps) {
  return (
    <input
      className={classNames(
        "w-full h-11 rounded-xl border border-border bg-bg-inset px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 outline-none transition-all focus:border-brand focus:ring-2 focus:ring-brand/30",
        className
      )}
      {...props}
    />
  );
}

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {}

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea
      className={classNames(
        "w-full rounded-xl border border-border bg-bg-inset px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/70 outline-none transition-all focus:border-brand focus:ring-2 focus:ring-brand/30",
        className
      )}
      {...props}
    />
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {}

export function Select({ className, children, ...props }: SelectProps) {
  return (
    <select
      className={classNames(
        "w-full h-11 rounded-xl border border-border bg-bg-inset px-3.5 text-sm text-foreground outline-none transition-all focus:border-brand focus:ring-2 focus:ring-brand/30",
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}

// ── Spinner ───────────────────────────────────────────────────────────────────
export function Spinner({ className }: { className?: string }) {
  return <RefreshCw className={classNames("animate-spin", className)} size={18} />;
}

// ── EmptyState ────────────────────────────────────────────────────────────────
export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
      {icon && <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">{icon}</div>}
      <div className="text-base font-semibold text-foreground">{title}</div>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}

// ── StatCard ──────────────────────────────────────────────────────────────────
export function StatCard({ label, value, sub, accent, icon }: { label: string; value: ReactNode; sub?: ReactNode; accent?: "brand" | "yes" | "no" | "success" | "warning" | "neutral"; icon?: ReactNode }) {
  const accentCls = {
    brand: "text-violet-300",
    yes: "text-yes",
    no: "text-no",
    success: "text-emerald-400",
    warning: "text-amber-400",
    neutral: "text-foreground",
  }[accent ?? "neutral"];
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
          <div className={classNames("mt-1.5 font-mono-nums text-2xl font-bold tracking-tight", accentCls)}>{value}</div>
          {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
        </div>
        {icon && <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">{icon}</div>}
      </div>
    </Card>
  );
}

// ── Tabs ──────────────────────────────────────────────────────────────────────
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-bg-subtle p-1">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={classNames(
            "h-9 rounded-lg px-3.5 text-sm font-semibold transition-all",
            value === t.id ? "bg-bg-elevated text-foreground shadow-sm shadow-black/20 border border-border" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ── Modal ─────────────────────────────────────────────────────────────────────
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; wide?: boolean }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <div className={classNames("relative w-full max-h-[90vh] overflow-auto rounded-2xl border border-border bg-card p-6 shadow-2xl shadow-black/50", wide ? "max-w-3xl" : "max-w-md")} onClick={(e) => e.stopPropagation()}>
        {title && <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">✕</button></div>}
        {children}
      </div>
    </div>
  );
}

// ── PageHeader ────────────────────────────────────────────────────────────────
export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

// ── Divider ───────────────────────────────────────────────────────────────────
export function Divider() {
  return <div className="h-px w-full bg-border" />;
}
