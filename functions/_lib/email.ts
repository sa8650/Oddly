/**
 * Oddly backend — email delivery.
 *
 * Default provider is "log": no external mail is sent; the rendered body is
 * returned so the API can surface the OTP in development. Production can use
 * "resend" or "mailgun" (configure keys via secrets). No secrets are committed.
 */

import { Env } from "./core.ts";

export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
  html?: string;
}

export interface SendResult {
  delivered: boolean;
  provider: string;
  /** In "log" mode this is the rendered body (e.g. contains the OTP). */
  preview?: string;
}

export async function sendEmail(env: Env, msg: EmailMessage): Promise<SendResult> {
  const provider = (env.EMAIL_PROVIDER || "log").toLowerCase();
  const from = env.EMAIL_FROM || "no-reply@oddly.example";

  if (provider === "log") {
    return { delivered: true, provider: "log", preview: msg.body };
  }

  if (provider === "resend") {
    const key = env.RESEND_API_KEY;
    if (!key) return { delivered: false, provider: "resend" };
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [msg.to],
          subject: msg.subject,
          text: msg.body,
          html: msg.html || msg.body,
        }),
      });
      return { delivered: res.ok, provider: "resend" };
    } catch {
      return { delivered: false, provider: "resend" };
    }
  }

  if (provider === "mailgun") {
    const key = env.MAILGUN_API_KEY;
    const domain = env.MAILGUN_DOMAIN;
    if (!key || !domain) return { delivered: false, provider: "mailgun" };
    try {
      const form = new URLSearchParams();
      form.set("from", from);
      form.set("to", msg.to);
      form.set("subject", msg.subject);
      form.set("text", msg.body);
      if (msg.html) form.set("html", msg.html);
      const res = await fetch(`https://api.mailgun.net/v3/${domain}/messages`, {
        method: "POST",
        headers: {
          Authorization: "Basic " + btoa(`api:${key}`),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      });
      return { delivered: res.ok, provider: "mailgun" };
    } catch {
      return { delivered: false, provider: "mailgun" };
    }
  }

  return { delivered: false, provider: "unknown" };
}

export function otpEmailBody(code: string, purpose: string): string {
  const action =
    purpose === "signup"
      ? "verify your Oddly account"
      : purpose === "login"
      ? "sign in to Oddly"
      : purpose === "email_change"
      ? "confirm your new email"
      : "reset your Oddly password";
  return [
    `Your Oddly verification code is: ${code}`,
    ``,
    `This code is used to ${action}. It expires in 10 minutes.`,
    `If you did not request this, you can ignore this email.`,
    ``,
    `— The Oddly Team`,
  ].join("\n");
}

export function announcementEmailBody(title: string, body: string): string {
  return [`${title}`, ``, body, ``, `— The Oddly Team`].join("\n");
}
