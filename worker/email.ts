import type { Env } from "./env";
import { credentialRow, decryptCredential } from "./secrets";

export type EmailErrorCode = "NOT_CONFIGURED" | "CREDENTIAL_UNREADABLE" | "PROVIDER_REJECTED" | "PROVIDER_UNREACHABLE";

export interface EmailResult {
  ok: boolean;
  error?: string;
  code?: EmailErrorCode;
}

export interface EmailConfig {
  apiKey: string;
  from: string;
}

export async function loadEmailConfig(env: Env): Promise<{ ok: true; config: EmailConfig } | { ok: false; result: EmailResult }> {
  let from: { value: string } | null = null;
  let row: Awaited<ReturnType<typeof credentialRow>> = null;
  try {
    from = await env.DB.prepare("SELECT value FROM platform_settings WHERE key = 'email_from'").first<{ value: string }>();
    row = await credentialRow(env.DB, "resend");
  } catch {
    return {
      ok: false,
      result: {
        ok: false,
        code: "NOT_CONFIGURED",
        error: "Email delivery is not available right now. An administrator must finish email configuration in Admin Settings.",
      },
    };
  }
  if (!row || !from?.value) {
    return {
      ok: false,
      result: {
        ok: false,
        code: "NOT_CONFIGURED",
        error: "Email is not configured. An administrator must add the Resend API key and sender address in Admin Settings.",
      },
    };
  }
  try {
    const apiKey = await decryptCredential(env, "resend", row);
    return { ok: true, config: { apiKey, from: from.value } };
  } catch {
    return {
      ok: false,
      result: { ok: false, code: "CREDENTIAL_UNREADABLE", error: "The stored Resend API key cannot be read. An administrator must save it again." },
    };
  }
}

const REJECTED_MESSAGES: Record<number, string> = {
  401: "The Resend API key was rejected.",
  403: "Resend refused the sender. Verify the sender domain in Resend.",
  422: "Resend rejected the sender address or message.",
  429: "Resend rate limit reached. Try again later.",
};

/**
 * The single outbound email path for the application. Reads the encrypted Resend key and sender
 * address from the secure configuration store. Returns a safe error and never reports success unless
 * the provider accepted the message.
 */
export async function sendEmail(env: Env, to: string, subject: string, text: string): Promise<EmailResult> {
  const loaded = await loadEmailConfig(env);
  if (!loaded.ok) return loaded.result;
  const { apiKey, from } = loaded.config;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], subject, text }),
    });
    if (!res.ok) {
      return { ok: false, code: "PROVIDER_REJECTED", error: REJECTED_MESSAGES[res.status] ?? `Resend responded with HTTP ${res.status}.` };
    }
    return { ok: true };
  } catch {
    return { ok: false, code: "PROVIDER_UNREACHABLE", error: "Could not reach the email provider." };
  }
}
