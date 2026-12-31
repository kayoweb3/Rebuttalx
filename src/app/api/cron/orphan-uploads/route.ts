import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { serverEnv } from "@/lib/env";
import { cleanupOrphanUploads } from "@/lib/storage/orphans";

/**
 * GET /api/cron/orphan-uploads[?dry_run=1]
 * Called daily by Vercel Cron (vercel.json), which sends
 * `Authorization: Bearer $CRON_SECRET`. Deletes Storage objects that no
 * media_assets row references and that are older than ORPHAN_UPLOAD_MAX_AGE_HOURS.
 */
export async function GET(request: Request) {
  const secret = serverEnv().cronSecret;
  if (!secret) return NextResponse.json({ ok: false, error: "CRON_SECRET not configured" }, { status: 503 });

  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const dryRun = new URL(request.url).searchParams.get("dry_run") === "1";
  try {
    const report = await cleanupOrphanUploads({ dryRun, trigger: "cron" });
    return NextResponse.json({ ok: true, ...report }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[cron] orphan cleanup failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: "Cleanup failed" }, { status: 500 });
  }
}
