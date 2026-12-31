import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import type { TablesInsert } from "@/types/database";

export type AuditEntry = TablesInsert<"audit_workflow_logs">;

/**
 * Appends an audit row with the admin client. Call it only after the caller is
 * authorized (getUser() passed, or an HMAC-verified webhook), because
 * audit_workflow_logs RLS lets only staff insert.
 *
 * Never throws: an audit failure must not break the user's request.
 * It is reported to the server log instead.
 */
export async function writeAuditLog(entry: AuditEntry): Promise<void> {
  try {
    const { error } = await createAdminClient().from("audit_workflow_logs").insert(entry);
    if (error) console.error("[audit] insert failed", error.message, entry.action);
  } catch (err) {
    console.error("[audit] insert threw", err instanceof Error ? err.message : err, entry.action);
  }
}
