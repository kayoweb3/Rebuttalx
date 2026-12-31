"use server";

import { refresh } from "next/cache";

import type { AdminActionState } from "@/lib/admin/schemas";
import { authorizeStaff } from "@/lib/auth";
import { cleanupOrphanUploads, formatBytes } from "@/lib/storage/orphans";

/** Admin-only: delete orphaned uploads now (same rules as the daily cron). */
export async function deleteOrphanUploads(): Promise<AdminActionState> {
  const guard = await authorizeStaff("admin");
  if (!guard.ok) return { status: "error", message: guard.status === 401 ? "Session expired." : "Only admins can run storage cleanup." };
  try {
    const r = await cleanupOrphanUploads({ dryRun: false, trigger: "admin", actorId: guard.ctx.user.id });
    refresh();
    const failed = r.buckets.reduce((n, b) => n + b.failed, 0);
    return {
      status: failed ? "error" : "success",
      message: `Deleted ${r.totalDeleted} orphaned file(s), ${formatBytes(r.totalBytes)}.${failed ? ` ${failed} could not be deleted (see audit log).` : ""}${r.complete ? "" : " More remain: run again."}`,
    };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "Cleanup failed." };
  }
}
