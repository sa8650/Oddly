import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, Field, Notice } from "../lib/ui";

type Mode = "login" | "register" | "verify" | "forgot" | "reset";

export function AuthPage({ mode }: { mode: Mode }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = params.get("next") && params.get("next")!.startsWith("/") ? params.get("next")! : "/";

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    setInfo(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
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
    if (mode === "login")
      run(async () => {
        await api("/api/auth/login", { body: { email, password } });
        await refresh();
        navigate(next, { replace: true });
      });
    if (mode === "register")
      run(async () => {
        const r = await api<{ verified: boolean; message: string }>("/api/auth/register", { body: { email, password, username: username || undefined } });
        if (r.verified) {
          navigate(`/login?email=${encodeURIComponent(email)}`, { replace: true });
        } else {
          setInfo(r.message);
          navigate(`/verify?email=${encodeURIComponent(email)}`, { replace: true });
        }
      });
    if (mode === "verify")
      run(async () => {
        await api("/api/auth/verify", { body: { email, code } });
        await refresh();
        navigate(next === "/" ? "/" : next, { replace: true });
      });
    if (mode === "forgot")
      run(async () => {
        const r = await api<{ message: string }>("/api/auth/forgot", { body: { email } });
        setInfo(r.message);
        navigate(`/reset?email=${encodeURIComponent(email)}`, { replace: true });
      });
    if (mode === "reset")
      run(async () => {
        const r = await api<{ message?: string }>("/api/auth/reset", { body: { email, code, password } });
        setInfo(r.message ?? "Password updated. Log in with your new password.");
        setTimeout(() => navigate("/login", { replace: true }), 800);
      });
  };

  const resend = () =>
    run(async () => {
      const r = await api<{ message: string }>("/api/auth/resend-verification", { body: { email } });
      setInfo(r.message);
    });

  return (
    <div className="max-w-sm mx-auto w-full flex flex-col gap-4 pt-4">
      <h1 className="text-xl font-semibold">{titles[mode]}</h1>
      <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
        {(mode === "login" || mode === "register" || mode === "verify" || mode === "forgot" || mode === "reset") && (
          <Field label="Email">
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        )}
        {mode === "register" && (
          <Field label="Username (optional)" hint="3 to 24 letters, numbers, or underscores. You also get a public 8-digit User ID.">
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" maxLength={24} />
          </Field>
        )}
        {(mode === "login" || mode === "register" || mode === "reset") && (
          <Field label={mode === "reset" ? "New password" : "Password"} hint={mode === "register" || mode === "reset" ? "At least 10 characters." : undefined}>
            <input
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              minLength={mode === "login" ? 1 : 10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}
        {(mode === "verify" || mode === "reset") && (
          <Field label="6-digit code" hint="Codes expire after 10 minutes.">
            <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="tabular tracking-widest" />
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
          <button onClick={resend} disabled={busy || !email} className="text-left hover:text-ink disabled:opacity-40">
            Resend code
          </button>
        )}
        {(mode === "forgot" || mode === "reset") && <Link to="/login" className="hover:text-ink">Back to log in</Link>}
      </div>
    </div>
  );
}
