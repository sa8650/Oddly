import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useSiteSettings } from "../lib/settings";
import { Button, Field, Notice } from "../lib/ui";
import { safeNext } from "../lib/nav";

type Mode = "login" | "register" | "verify" | "forgot" | "reset";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function clientFieldErrors(mode: Mode, v: { email: string; password: string; confirm: string; username: string; code: string }): Record<string, string> {
  const errs: Record<string, string> = {};
  if (!EMAIL_RE.test(v.email.trim())) errs.email = "Enter a valid email address.";
  if (mode === "register" || mode === "reset") {
    if (v.password.length < 10) errs.password = "Password must be at least 10 characters.";
    else if (!/[A-Za-z]/.test(v.password) || !/[0-9]/.test(v.password)) errs.password = "Password must include a letter and a number.";
  }
  if (mode === "register") {
    if (v.confirm !== v.password) errs.confirm = "Passwords do not match.";
    if (v.username && !/^[a-zA-Z0-9_]{3,24}$/.test(v.username)) errs.username = "Username must be 3 to 24 letters, numbers, or underscores.";
  }
  if ((mode === "verify" || mode === "reset") && !/^[0-9]{6}$/.test(v.code)) errs.code = "Enter the 6-digit code from your email.";
  return errs;
}

export function AuthPage({ mode }: { mode: Mode }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const { settings } = useSiteSettings();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get("next"));

  const run = async (fn: (nav: (to: string) => void) => Promise<void>) => {
    setBusy(true);
    setErr(null);
    setInfo(null);
    setFieldErrors({});
    try {
      await fn((to) => navigate(to, { replace: true }));
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === "EMAIL_NOT_VERIFIED" && mode === "login") {
          navigate(`/verify?email=${encodeURIComponent(email)}`, { replace: true });
          return;
        }
        if (e.field) setFieldErrors({ [e.field]: e.message });
        else setErr(e.message);
      } else {
        setErr("Could not reach the server. Check your connection and try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const titles: Record<Mode, string> = {
    login: "Log in",
    register: "Create account",
    verify: "Verify your email",
    forgot: "Reset password",
    reset: "Choose a new password",
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs = clientFieldErrors(mode, { email, password, confirm, username, code });
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;
    if (mode === "login")
      run(async (nav) => {
        await api("/api/auth/login", { body: { email: email.trim().toLowerCase(), password } });
        await refresh();
        nav(next);
      });
    if (mode === "register")
      run(async (nav) => {
        const r = await api<{ verified: boolean; message: string }>("/api/auth/register", {
          body: { email: email.trim().toLowerCase(), password, username: username.trim() || undefined },
        });
        if (r.verified) {
          nav(`/login?email=${encodeURIComponent(email.trim())}`);
        } else {
          setInfo(r.message);
          nav(`/verify?email=${encodeURIComponent(email.trim())}`);
        }
      });
    if (mode === "verify")
      run(async (nav) => {
        await api("/api/auth/verify", { body: { email: email.trim().toLowerCase(), code } });
        await refresh();
        nav(next);
      });
    if (mode === "forgot")
      run(async (nav) => {
        const r = await api<{ message: string }>("/api/auth/forgot", { body: { email: email.trim().toLowerCase() } });
        setInfo(r.message);
        nav(`/reset?email=${encodeURIComponent(email.trim())}`);
      });
    if (mode === "reset")
      run(async (nav) => {
        await api<{ message?: string }>("/api/auth/reset", { body: { email: email.trim().toLowerCase(), code, password } });
        setInfo("Password updated. Log in with your new password.");
        setTimeout(() => navigate("/login", { replace: true }), 800);
      });
  };

  const resend = () =>
    run(async () => {
      const r = await api<{ message: string }>("/api/auth/resend-verification", { body: { email: email.trim().toLowerCase() } });
      setInfo(r.message);
    });

  return (
    <div className="max-w-sm mx-auto w-full flex flex-col gap-4 pt-4">
      <h1 className="text-xl font-semibold">{titles[mode]}</h1>
      {mode === "register" && settings && !settings.emailVerificationRequired && (
        <Notice>Email verification is off: you can sign in as soon as your account is created.</Notice>
      )}
      {mode === "register" && settings?.emailVerificationRequired && (
        <Notice>After creating your account, enter the 6-digit code emailed to you to finish signing up.</Notice>
      )}
      {mode === "login" && params.get("reason") === "expired" && (
        <Notice tone="warn">Your session expired or was revoked by the server, so you were signed out. Sign in again to continue.</Notice>
      )}
      {mode === "login" && settings && !settings.emailVerificationRequired && (
        <Notice>Email verification is not required to sign in.</Notice>
      )}
      {mode === "verify" && (
        <Notice>Enter the 6-digit code from your email. It expires in 10 minutes. If you signed in before verifying, you were sent here to finish verification.</Notice>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
        <Field label="Email" error={fieldErrors.email}>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!fieldErrors.email}
          />
        </Field>
        {mode === "register" && (
          <Field label="Username (optional)" error={fieldErrors.username} hint="3 to 24 letters, numbers, or underscores. You also get a public 8-digit User ID.">
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" maxLength={24} aria-invalid={!!fieldErrors.username} />
          </Field>
        )}
        {(mode === "login" || mode === "register" || mode === "reset") && (
          <Field
            label={mode === "reset" ? "New password" : "Password"}
            error={fieldErrors.password}
            hint={mode === "register" || mode === "reset" ? "At least 10 characters, including a letter and a number." : undefined}
          >
            <input
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!fieldErrors.password}
            />
          </Field>
        )}
        {mode === "register" && (
          <Field label="Confirm password" error={fieldErrors.confirm}>
            <input
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-invalid={!!fieldErrors.confirm}
            />
          </Field>
        )}
        {(mode === "verify" || mode === "reset") && (
          <Field label="6-digit code" error={fieldErrors.code} hint="Codes expire after 10 minutes.">
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              className="tabular tracking-widest"
              aria-invalid={!!fieldErrors.code}
            />
          </Field>
        )}
        {err && <Notice tone="error">{err}</Notice>}
        {info && <Notice tone="success">{info}</Notice>}
        <Button type="submit" variant="primary" loading={busy} disabled={busy}>
          {{ login: "Log in", register: "Create account", verify: "Verify email", forgot: "Send reset code", reset: "Set new password" }[mode]}
        </Button>
      </form>
      <div className="flex flex-col gap-2 text-base text-ink-2">
        {mode === "login" && (
          <>
            <Link to="/forgot" className="hover:text-ink">Forgot password?</Link>
            <Link to="/register" className="hover:text-ink">Create an account</Link>
          </>
        )}
        {mode === "register" && <Link to="/login" className="hover:text-ink">Already have an account? Log in</Link>}
        {mode === "verify" && (
          <button type="button" onClick={resend} disabled={busy || !email} className="text-left hover:text-ink disabled:opacity-40">
            Resend code
          </button>
        )}
        {(mode === "forgot" || mode === "reset") && <Link to="/login" className="hover:text-ink">Back to log in</Link>}
      </div>
    </div>
  );
}
