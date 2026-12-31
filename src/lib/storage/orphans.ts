import "server-only";

import { writeAuditLog } from "@/lib/audit";
import { serverEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import type { StorageBucket } from "@/types/database";

export const ORPHAN_BUCKETS = ["evidence-media", "fact-bank-assets"] as const satisfies readonly StorageBucket[];
/** Per bucket per run: keeps one run well inside a serverless time limit. */
const MAX_PER_RUN = 500;
/** Storage `remove()` batch size. */
const BATCH = 100;

export type BucketReport = { bucket: StorageBucket; found: number; bytes: number; deleted: number; failed: number; oldest: string | null };
export type OrphanReport = { dryRun: boolean; maxAgeHours: number; buckets: BucketReport[]; totalFound: number; totalDeleted: number; totalBytes: number; complete: boolean };

/**
 * Finds (and unless `dryRun`, deletes) Storage objects that no media_assets row
 * references and that are older than ORPHAN_UPLOAD_MAX_AGE_HOURS (min 6 h).
 * Only the app's own upload paths are candidates (see migration 006).
 * Admin client: call only from the CRON_SECRET route or after an admin check.
 */
export async function cleanupOrphanUploads(opts: { dryRun: boolean; trigger: "cron" | "admin"; actorId?: string }): Promise<OrphanReport> {
  const maxAgeHours = serverEnv().orphanMaxAgeHours;
  const db = createAdminClient();
  const buckets: BucketReport[] = [];

  for (const bucket of ORPHAN_BUCKETS) {
    const { data, error } = await db.rpc("list_orphan_uploads", {
      p_bucket: bucket,
      p_older_than_seconds: maxAgeHours * 3600,
      p_limit: MAX_PER_RUN,
    });
    if (error) throw new Error(`list_orphan_uploads(${bucket}) failed: ${error.message}`);
    const rows = data ?? [];
    const report: BucketReport = {
      bucket,
      found: rows.length,
      bytes: rows.reduce((n, r) => n + Number(r.size_bytes || 0), 0),
      deleted: 0,
      failed: 0,
      oldest: rows[0]?.created_at ?? null,
    };

    if (!opts.dryRun) {
      for (let i = 0; i < rows.length; i += BATCH) {
        const paths = rows.slice(i, i + BATCH).map((r) => r.name);
        const { data: removed, error: rmError } = await db.storage.from(bucket).remove(paths);
        if (rmError) {
          console.error(`[orphans] remove failed in ${bucket}`, rmError.message);
          report.failed += paths.length;
        } else {
          report.deleted += removed?.length ?? 0;
          report.failed += paths.length - (removed?.length ?? 0);
        }
      }
    }
    buckets.push(report);
  }

  const result: OrphanReport = {
    dryRun: opts.dryRun,
    maxAgeHours,
    buckets,
    totalFound: buckets.reduce((n, b) => n + b.found, 0),
    totalDeleted: buckets.reduce((n, b) => n + b.deleted, 0),
    totalBytes: buckets.reduce((n, b) => n + b.bytes, 0),
    // A full page means more may be waiting for the next run.
    complete: buckets.every((b) => b.found < MAX_PER_RUN),
  };

  if (!opts.dryRun) {
    await writeAuditLog({
      entity_type: "storage",
      actor_id: opts.actorId ?? null,
      actor_kind: opts.trigger === "admin" ? "admin" : "system",
      workflow_step: "maintenance",
      action: "storage.orphans.cleaned",
      status: buckets.some((b) => b.failed > 0) ? "failed" : "success",
      details: { trigger: opts.trigger, max_age_hours: maxAgeHours, complete: result.complete, buckets },
      error_message: buckets.some((b) => b.failed > 0) ? `${buckets.reduce((n, b) => n + b.failed, 0)} object(s) could not be deleted` : null,
    });
  }
  return result;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.max(0, Math.round(bytes / 1024))} KB`;
}
