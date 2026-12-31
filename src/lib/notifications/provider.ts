import "server-only";

import { serverEnv } from "@/lib/env";

export type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Provider-side idempotency: a retry with the same key never sends twice. */
  idempotencyKey: string;
  headers?: Record<string, string>;
};
export type SendResult =
  | { ok: true; messageId: string | null }
  | { ok: false; retryable: boolean; error: string }
  | { ok: false; notConfigured: true };

/** Resend (https://resend.com) REST adapter. Swap this file to change provider. */
export async function sendEmail(email: OutgoingEmail): Promise<SendResult> {
  const { resendApiKey, from, replyTo } = serverEnv().email;
  if (!resendApiKey || !from) return { ok: false, notConfigured: true };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${resendApiKey}`,
        "content-type": "application/json",
        "idempotency-key": email.idempotencyKey.slice(0, 256),
      },
      body: JSON.stringify({
        from,
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(email.headers ? { headers: email.headers } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as { id?: string; message?: string; name?: string } | null;
    if (res.ok) return { ok: true, messageId: body?.id ?? null };
    // 4xx (bad address, unverified domain) won't fix itself; 429/5xx will.
    return { ok: false, retryable: res.status === 429 || res.status >= 500, error: `Resend ${res.status}: ${body?.message ?? body?.name ?? "error"}`.slice(0, 500) };
  } catch (err) {
    return { ok: false, retryable: true, error: err instanceof Error ? err.message : "network error" };
  }
}
