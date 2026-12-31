import "server-only";

import { createHmac } from "node:crypto";

import { serverEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

export type RateRule = { limit: number; windowSeconds: number };
export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/**
 * Client IP as Vercel reports it (`x-forwarded-for` is set by Vercel's edge,
 * and its first entry is the client). Returns null when unknown.
 */
export function clientIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim() || "";
  return ip && ip.length <= 64 ? ip : null;
}

/** Keyed hash so raw IPs never reach the database. */
function ipSubject(ip: string): string {
  return "ip:" + createHmac("sha256", serverEnv().supabaseSecretKey).update(ip).digest("hex").slice(0, 32);
}

/**
 * Fixed-window limits per user and per client IP (DB function `rate_limit_hit`,
 * service_role only; call after `getUser()`). Fails OPEN on store errors: this
 * is burst protection, and the plan quota still applies behind it.
 */
export async function checkRateLimit(
  bucket: string,
  subjects: { userId: string; ip: string | null },
  rules: { user: RateRule; ip: RateRule },
): Promise<RateLimitResult> {
  const checks: { subject: string; rule: RateRule }[] = [{ subject: `user:${subjects.userId}`, rule: rules.user }];
  if (subjects.ip) checks.push({ subject: ipSubject(subjects.ip), rule: rules.ip });

  try {
    const db = createAdminClient();
    const results = await Promise.all(
      checks.map(({ subject, rule }) =>
        db.rpc("rate_limit_hit", { p_bucket: bucket, p_subject: subject, p_window_seconds: rule.windowSeconds, p_limit: rule.limit }),
      ),
    );
    let retryAfter = 0;
    for (const { data, error } of results) {
      if (error) throw new Error(error.message);
      const r = data as { allowed?: boolean; retry_after?: number } | null;
      if (r && r.allowed === false) retryAfter = Math.max(retryAfter, r.retry_after ?? 60);
    }
    return retryAfter > 0 ? { ok: false, retryAfterSeconds: retryAfter } : { ok: true };
  } catch (err) {
    console.error(`[rate-limit] ${bucket} check failed; allowing`, err instanceof Error ? err.message : err);
    return { ok: true };
  }
}

export function formatRetry(seconds: number): string {
  return seconds < 90 ? `${Math.max(1, Math.round(seconds))} seconds` : `${Math.ceil(seconds / 60)} minutes`;
}
