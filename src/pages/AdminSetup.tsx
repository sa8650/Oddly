import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { api, ApiError } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { Button, Field, Notice, Spinner } from "../lib/ui";

interface SetupStatus {
  needsSetup: boolean;
  bootstrapConfigured: boolean;
}

const PASSWORD_RULE = /(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9])/;

export function AdminSetup() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (redirectTimer.current) clearTimeout(redirectTimer.current);
  }, []);
  const { data, loading, error, reload } = useAsync(() => api<SetupStatus>("/api/setup/status", { method: "GET" }), []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [secret, setSecret] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) errs.email = "Enter a valid administrator email address.";
    if (password.length < 14 || !PASSWORD_RULE.test(password))
      errs.password = "Administrator password must be at least 14 characters and include upper and lower case letters, a number, and a symbol.";
    if (confirm !== password) errs.confirm = "Passwords do not match.";
    if (!secret.trim()) errs.bootstrapSecret = "Enter the ADMIN_BOOTSTRAP_SECRET configured in Cloudflare Pages.";
    setFieldErrors(errs);
    setErr(null);
    if (Object.keys(errs).length > 0) return;
    setBusy(true);
    try {
      await api("/api/setup/bootstrap-admin", {
        method: "POST",
        body: { email: email.trim().toLowerCase(), password, bootstrapSecret: secret.trim() },
      });
      setDone(true);
      setSecret("");
      setPassword("");
      setConfirm("");
      reload();
      // Redirect to /login (which then lands on /admin via ?next=).
      redirectTimer.current = setTimeout(() => navigate("/login?next=/admin", { replace: true }), 1800);
    } catch (ex) {
      if (ex instanceof ApiError && ex.status === 401) {
        setFieldErrors({ bootstrapSecret: "Bootstrap secret is incorrect. Check the value in Cloudflare Pages (Variables and Secrets) and try again." });
      } else if (ex instanceof ApiError && ex.status === 404) {
        setErr("Setup is no longer available: a superadmin already exists. Sign in with the administrator account.");
        reload();
      } else if (ex instanceof ApiError && ex.field) {
        setFieldErrors({ [ex.field]: ex.message });
      } else {
        setErr(ex instanceof ApiError ? ex.message : "Setup could not be completed. Check your connection and try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="max-w-md mx-auto w-full pt-6">
        <Spinner />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-md mx-auto w-full flex flex-col gap-4 pt-6">
        <h1 className="text-xl font-semibold">Administrator setup</h1>
        <Notice tone="error">{error ?? "Setup status unavailable."} If this persists, check that the D1 binding and migrations are configured (see DEPLOYMENT.md).</Notice>
        <Button variant="outline" onClick={() => reload()}>Retry</Button>
      </div>
    );
  }

  if (!data.needsSetup) {
    return (
      <div className="max-w-md mx-auto w-full flex flex-col gap-4 pt-6">
        <h1 className="text-xl font-semibold">Administrator setup complete</h1>
        <Notice tone="success">
          A superadmin account already exists, so the setup form is closed. This page cannot create or replace an administrator.
        </Notice>
        <p className="text-base text-ink-2">
          Sign in with the administrator account to open the Admin Console. Afterwards, remove <span className="text-ink tabular">ADMIN_BOOTSTRAP_SECRET</span> from
          Cloudflare Pages Variables and Secrets.
        </p>
        {me?.adminRole ? (
          <Button variant="primary" onClick={() => navigate("/admin")}>Open Admin Console</Button>
        ) : (
          <Button variant="primary" onClick={() => navigate("/login?next=/admin")}>Go to sign in</Button>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto w-full flex flex-col gap-4 pt-6">
      <div>
        <h1 className="text-xl font-semibold">Set up the first administrator</h1>
        <p className="text-base text-ink-2 mt-1">
          This one-time page creates the first superadmin. It closes permanently as soon as a superadmin exists.
        </p>
      </div>
      {done ? (
        <>
          <Notice tone="success">Superadmin created. Remove ADMIN_BOOTSTRAP_SECRET from Cloudflare Pages, then sign in.</Notice>
          <Button variant="primary" onClick={() => navigate("/login?next=/admin")}>Continue to sign in</Button>
        </>
      ) : !data.bootstrapConfigured ? (
        <Notice tone="warn">
          Setup cannot run yet: <span className="tabular">ADMIN_BOOTSTRAP_SECRET</span> is not set in Cloudflare Pages. Add it under Settings &gt; Variables and
          Secrets (Production and Preview), redeploy, then reload this page. The secret is only needed until the first superadmin exists.
        </Notice>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <Field label="Administrator email" error={fieldErrors.email} hint="If this email already has an account, its existing password is kept and the superadmin role is added.">
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field
            label="Password"
            error={fieldErrors.password}
            hint="At least 14 characters with upper and lower case letters, a number, and a symbol. Only used if this email has no account yet."
          >
            <input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field label="Confirm password" error={fieldErrors.confirm}>
            <input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          <Field label="ADMIN_BOOTSTRAP_SECRET" error={fieldErrors.bootstrapSecret} hint="The secret configured in Cloudflare Pages. It is sent once over HTTPS and never shown or stored by this page.">
            <input type="password" autoComplete="off" spellCheck={false} required value={secret} onChange={(e) => setSecret(e.target.value)} />
          </Field>
          {err && <Notice tone="error">{err}</Notice>}
          <Button type="submit" variant="primary" loading={busy} disabled={busy}>
            Create superadmin
          </Button>
          <p className="text-xs text-ink-3">
            After setup, sign in at <Link to="/login" className="text-accent hover:underline">/login</Link> and remove the bootstrap secret from Cloudflare Pages.
          </p>
        </form>
      )}
    </div>
  );
}
