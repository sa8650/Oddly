import type { Env } from "./env";

export interface EmailResult {
  ok: boolean;
  error?: string;
}

export async function sendEmail(env: Env, to: string, subject: string, text: string): Promise<EmailResult> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    return { ok: false, error: "Email provider is not configured." };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }),
    });
    if (!res.ok) return { ok: false, error: `Provider responded ${res.status}.` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Provider unreachable." };
  }
}
