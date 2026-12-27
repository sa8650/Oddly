import { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, Card, Input, Label, Spinner } from "../components/ui";
import { Mail, Lock, User as UserIcon, AtSign, Sparkles, Eye, EyeOff, ShieldCheck } from "lucide-react";

export function RegisterPage() {
  const { refresh } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<"form" | "verify">("form");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [code, setCode] = useState("");
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signupCredits, setSignupCredits] = useState<number>(0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ user_id: string; email_verified: boolean; signup_credits: number; dev_otp?: string }>("/api/auth/register", {
        email, password, displayName, username,
      });
      setSignupCredits(res.signup_credits ?? 0);
      setDevOtp(res.dev_otp ?? null);
      setStep("verify");
    } catch (e: any) {
      setError(e?.message || "Registration failed");
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/auth/verify-otp", { email, code: code.trim() });
      await refresh();
      navigate("/", { replace: true });
    } catch (e: any) {
      setError(e?.message || "Verification failed");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ sent: boolean; dev_otp?: string }>("/api/auth/resend-otp", { email });
      if (res.dev_otp) setDevOtp(res.dev_otp);
    } catch (e: any) {
      setError(e?.message || "Could not resend code");
    } finally {
      setBusy(false);
    }
  };

  if (step === "verify") {
    return (
      <div className="mx-auto flex max-w-md flex-col justify-center">
        <Card className="p-8">
          <div className="mb-6 flex flex-col items-center text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400">
              <ShieldCheck size={24} />
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight">Verify your email</h1>
            <p className="mt-2 text-sm text-muted-foreground">We sent a 6-digit code to <span className="font-semibold text-foreground">{email}</span>.</p>
          </div>

          {signupCredits > 0 && (
            <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-center text-sm text-emerald-300">
              You'll receive <span className="font-bold">{signupCredits.toLocaleString()} virtual credits</span> after verification.
            </div>
          )}

          <form onSubmit={verify} className="space-y-4">
            <div>
              <Label htmlFor="code">Verification code</Label>
              <Input id="code" inputMode="numeric" autoFocus required autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" className="mt-1.5 text-center text-2xl font-mono-nums tracking-[0.4em]" />
            </div>

            {devOtp && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-center text-xs text-amber-300">
                <span className="font-bold">Dev mode:</span> the dev OTP is <span className="font-mono-nums text-base font-bold tracking-widest">{devOtp}</span>
                <div className="mt-1 text-[11px] text-muted-foreground">(In production this would be emailed to your inbox.)</div>
              </div>
            )}

            {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</div>}

            <Button type="submit" size="lg" className="w-full" disabled={busy || code.length < 4}>
              {busy ? <Spinner /> : "Verify & continue"}
            </Button>

            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <button type="button" onClick={resend} disabled={busy} className="hover:text-foreground underline-offset-4 hover:underline disabled:opacity-40">Resend code</button>
              <button type="button" onClick={() => setStep("form")} className="hover:text-foreground">Back</button>
            </div>
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-md flex-col justify-center">
      <Card className="p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-600 shadow-lg shadow-emerald-900/40">
            <Sparkles size={22} className="text-white" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">Create your account</h1>
          <p className="mt-1 text-sm text-muted-foreground">Virtual credits only. No real money anywhere.</p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="displayName">Display name</Label>
              <div className="relative mt-1.5">
                <UserIcon size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input id="displayName" required minLength={1} maxLength={60} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Ada" className="pl-9" />
              </div>
            </div>
            <div>
              <Label htmlFor="username">Username</Label>
              <div className="relative mt-1.5">
                <AtSign size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input id="username" required minLength={3} maxLength={30} pattern="[a-zA-Z0-9_.]+" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ada_lovelace" className="pl-9" />
              </div>
            </div>
          </div>
          <div>
            <Label htmlFor="email">Email</Label>
            <div className="relative mt-1.5">
              <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="pl-10" />
            </div>
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <div className="relative mt-1.5">
              <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input id="password" type={showPw ? "text" : "password"} required minLength={8} maxLength={200} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" className="pl-10 pr-11" />
              <button type="button" onClick={() => setShowPw((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</div>}

          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : "Create account"}
          </Button>

          <div className="text-center text-xs text-muted-foreground">
            Already have an account? <Link to="/login" className="text-violet-300 hover:underline underline-offset-4">Sign in</Link>
          </div>
        </form>
      </Card>
    </div>
  );
}
