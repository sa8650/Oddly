import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { api } from "../lib/api";
import { Button, Card, Input, Label, Spinner } from "../components/ui";
import { Mail, Lock, Sparkles, ShieldCheck } from "lucide-react";

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await api.post<{ sent: boolean; dev_otp?: string }>("/api/auth/forgot", { email });
      setSentTo(email);
      setDevOtp(res.dev_otp ?? null);
    } catch (e: any) {
      setError(e?.message || "Could not send reset link");
    } finally { setBusy(false); }
  };

  const reset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    if (newPw !== confirmPw) { setError("Passwords do not match"); setBusy(false); return; }
    try {
      await api.post("/api/auth/reset", { email: sentTo, code: code.trim(), password: newPw });
      navigate("/login", { replace: true, state: { from: "/" } });
    } catch (e: any) {
      setError(e?.message || "Reset failed");
    } finally { setBusy(false); }
  };

  const resend = async () => {
    setBusy(true); setError(null);
    try {
      const res = await api.post<{ sent: boolean; dev_otp?: string }>("/api/auth/forgot", { email: sentTo });
      setDevOtp(res.dev_otp ?? null);
    } catch (e: any) { setError(e?.message || "Could not resend"); }
    finally { setBusy(false); }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col justify-center">
      <Card className="p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-600 to-orange-600 shadow-lg shadow-amber-900/40">
            <Lock size={22} className="text-white" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">Reset password</h1>
          <p className="mt-1 text-sm text-muted-foreground">We'll send a code to your inbox.</p>
        </div>

        {!sentTo ? (
          <form onSubmit={send} className="space-y-4">
            <div>
              <Label>Email</Label>
              <div className="relative mt-1.5">
                <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="pl-10" />
              </div>
            </div>
            {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</div>}
            <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? <Spinner /> : "Send reset code"}</Button>
            <div className="text-center text-xs text-muted-foreground"><Link to="/login" className="text-violet-300 hover:underline underline-offset-4">Back to sign in</Link></div>
          </form>
        ) : (
          <form onSubmit={reset} className="space-y-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-center text-sm text-emerald-300">
              <ShieldCheck size={16} className="mx-auto mb-1" />
              Code sent to <span className="font-semibold">{sentTo}</span>
            </div>

            <div>
              <Label htmlFor="code">Reset code</Label>
              <Input id="code" autoFocus required inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" className="mt-1.5 text-center text-2xl font-mono-nums tracking-[0.4em]" />
            </div>

            {devOtp && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-center text-xs text-amber-300">
                <span className="font-bold">Dev mode:</span> the dev OTP is <span className="font-mono-nums text-base font-bold tracking-widest">{devOtp}</span>
              </div>
            )}

            <div>
              <Label htmlFor="newPw">New password</Label>
              <div className="relative mt-1.5">
                <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input id="newPw" type="password" required minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="At least 8 characters" className="pl-10" />
              </div>
            </div>
            <div>
              <Label htmlFor="confirmPw">Confirm password</Label>
              <Input id="confirmPw" type="password" required minLength={8} value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} placeholder="••••••••" className="mt-1.5" />
            </div>

            {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</div>}

            <Button type="submit" size="lg" className="w-full" disabled={busy || code.length < 4}>{busy ? <Spinner /> : "Reset password"}</Button>

            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <button type="button" onClick={resend} disabled={busy} className="hover:text-foreground underline-offset-4 hover:underline disabled:opacity-40">Resend code</button>
              <button type="button" onClick={() => { setSentTo(null); setCode(""); }} className="hover:text-foreground">Wrong email?</button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
