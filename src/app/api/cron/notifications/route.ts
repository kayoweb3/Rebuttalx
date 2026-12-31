import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { serverEnv } from "@/lib/env";
import { retryNotifications } from "@/lib/notifications/outbox";
import { requestNow } from "@/lib/time";

/**
 * GET /api/cron/notifications: daily Vercel Cron (Bearer CRON_SECRET).
 * Sends queued submitter emails whose post-response send never ran and
 * retries retryable failures (max 3 attempts, 72 h).
 */
export async function GET(request: Request) {
  const secret = serverEnv().cronSecret;
  if (!secret) return NextResponse.json({ ok: false, error: "CRON_SECRET not configured" }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await retryNotifications(await requestNow());
    return NextResponse.json({ ok: true, ...result }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[cron] notification retry failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: "Retry failed" }, { status: 500 });
  }
}
