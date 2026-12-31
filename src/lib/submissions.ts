import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { verifyUploadedMedia } from "@/lib/media/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { UploadedMedia } from "@/lib/validation/schemas";
import type { Database, MediaAssetRow } from "@/types/database";

type Parent = { table: "escalations"; key: "escalation_id"; id: string } | { table: "public_feedback"; key: "feedback_id"; id: string };

/**
 * Verifies and inserts media rows for a just-created escalation / feedback
 * row. On failure, deletes the parent row with the admin client (owners have
 * no delete policy), so a submission is never left half-recorded.
 */
export async function attachMediaOrRollback(
  supabase: SupabaseClient<Database>,
  userId: string,
  parent: Parent,
  items: UploadedMedia[],
): Promise<{ ok: true; rows: MediaAssetRow[] } | { ok: false; error: string }> {
  if (items.length === 0) return { ok: true, rows: [] };

  const parentRef = parent.key === "escalation_id" ? { escalation_id: parent.id } : { feedback_id: parent.id };
  const verified = await verifyUploadedMedia(supabase, userId, parentRef, items);

  if (verified.ok) {
    const { data, error } = await supabase.from("media_assets").insert(verified.rows).select("*");
    if (!error && data) return { ok: true, rows: data };
    console.error(`[${parent.table}] media insert failed`, error?.message);
  }

  await createAdminClient().from(parent.table).delete().eq("id", parent.id);
  return { ok: false, error: verified.ok ? "Could not record your attachments. Please try again." : verified.error };
}
