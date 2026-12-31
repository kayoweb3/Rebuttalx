import "server-only";

import { SUBMISSION_LIMITS, type SubmissionKind } from "./limits";
import { checkRateLimit, formatRetry } from "./rate-limit";
import { verifyCaptcha } from "./turnstile";

export type GuardFailure = { ok: false; status: 400 | 429 | 503; error: string; retryAfterSeconds?: number };
export type GuardResult = { ok: true } | GuardFailure;

/**
 * CAPTCHA, then burst limit, for one submission. Call after `getUser()` and
 * input validation, before any write.
 * `failOpenOnCaptchaOutage`: escalations are a safety channel, so a Cloudflare
 * outage must not block them (an invalid token still does).
 */
export async function guardSubmission(
  kind: SubmissionKind,
  opts: { userId: string; ip: string | null; captchaToken: unknown; failOpenOnCaptchaOutage?: boolean },
): Promise<GuardResult> {
  const captcha = await verifyCaptcha(opts.captchaToken, opts.ip);
  if (!captcha.ok) {
    if (captcha.reason === "unavailable" && opts.failOpenOnCaptchaOutage) {
      console.warn(`[captcha] verification unavailable; accepting ${kind} (fail-open)`);
    } else if (captcha.reason === "unavailable") {
      return { ok: false, status: 503, error: "The verification check is temporarily unavailable. Please try again in a minute." };
    } else {
      return { ok: false, status: 400, error: "Please complete the verification check and submit again." };
    }
  }

  const limit = await checkRateLimit(kind, { userId: opts.userId, ip: opts.ip }, SUBMISSION_LIMITS[kind]);
  if (!limit.ok) {
    return {
      ok: false,
      status: 429,
      retryAfterSeconds: limit.retryAfterSeconds,
      error: `You're submitting too quickly. Please try again in ${formatRetry(limit.retryAfterSeconds)}.`,
    };
  }
  return { ok: true };
}
