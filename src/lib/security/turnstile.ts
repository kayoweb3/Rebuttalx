import "server-only";

import { serverEnv } from "@/lib/env";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** Name of the hidden input the Turnstile widget adds to its form. */
export const TURNSTILE_FIELD = "cf-turnstile-response";

export type CaptchaResult =
  | { ok: true; skipped: boolean }
  /** `unavailable`: Cloudflare could not be reached (callers decide fail-open/closed). */
  | { ok: false; reason: "missing" | "invalid" | "unavailable" };

let warned = false;

/**
 * Verifies a Turnstile token server-side. Tokens are single-use and expire
 * after 300 s. With no TURNSTILE_SECRET_KEY configured, verification is
 * skipped (development / before keys are set) and a warning is logged once.
 */
export async function verifyCaptcha(token: unknown, ip: string | null): Promise<CaptchaResult> {
  const secret = serverEnv().turnstileSecretKey;
  if (!secret) {
    if (!warned && process.env.NODE_ENV === "production") {
      console.warn("[captcha] TURNSTILE_SECRET_KEY is not set: submissions are not CAPTCHA-protected.");
      warned = true;
    }
    return { ok: true, skipped: true };
  }
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return { ok: false, reason: "missing" };

  const form = new URLSearchParams({ secret, response: token });
  if (ip) form.set("remoteip", ip);
  try {
    const res = await fetch(SITEVERIFY, { method: "POST", body: form, signal: AbortSignal.timeout(5_000), cache: "no-store" });
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const body = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (body.success) return { ok: true, skipped: false };
    if (body["error-codes"]?.some((c) => c === "internal-error")) return { ok: false, reason: "unavailable" };
    return { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
