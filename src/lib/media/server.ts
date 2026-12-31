import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

import { kindForMime, SUPPORTING_MIME_TYPES } from "@/lib/constants/forms";
import { publicEnv, serverEnv } from "@/lib/env";
import type { mediaRef } from "@/lib/n8n/contracts";
import { createAdminClient } from "@/lib/supabase/admin";
import type { UploadedMedia } from "@/lib/validation/schemas";
import type { Database, MediaAssetRow, TablesInsert } from "@/types/database";

export const EVIDENCE_BUCKET = "evidence-media" as const;

type MediaParent =
  | { case_id: string }
  | { escalation_id: string }
  | { feedback_id: string };

type VerifyResult =
  | { ok: true; rows: TablesInsert<"media_assets">[] }
  | { ok: false; error: string };

/**
 * Re-verifies files the browser uploaded directly to Storage before any
 * media_assets row is created:
 *   - the path must be inside `{userId}/{parentId}/` (the user's own folder)
 *   - the object must exist (read with the USER's client, so storage RLS applies)
 *   - size and content type come from Storage metadata, not the client
 * The client-computed sha256 is stored as given (format-checked only). Nothing
 * re-hashes the stored object, so treat it as a dedupe hint, not proof of integrity.
 */
export async function verifyUploadedMedia(
  supabase: SupabaseClient<Database>,
  userId: string,
  parent: MediaParent,
  items: UploadedMedia[],
): Promise<VerifyResult> {
  const parentId = Object.values(parent)[0];
  const prefix = `${userId}/${parentId}/`;
  const maxBytes = publicEnv.maxUploadBytes;
  const rows: TablesInsert<"media_assets">[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    if (!item.storage_path.startsWith(prefix)) {
      return { ok: false, error: "An uploaded file is outside your upload folder. Please upload again." };
    }
    if (seen.has(item.storage_path)) continue;
    seen.add(item.storage_path);

    const { data: info, error } = await supabase.storage.from(EVIDENCE_BUCKET).info(item.storage_path);
    if (error || !info) {
      return { ok: false, error: `Upload not found for "${item.original_filename}". Please upload it again.` };
    }

    const size = info.size ?? item.size_bytes;
    const contentType = (info.contentType ?? item.mime_type).split(";")[0].trim().toLowerCase();

    if (!(SUPPORTING_MIME_TYPES as readonly string[]).includes(contentType)) {
      return { ok: false, error: `"${item.original_filename}" has an unsupported file type (${contentType}).` };
    }
    if (size > maxBytes) {
      return { ok: false, error: `"${item.original_filename}" exceeds the ${Math.round(maxBytes / 1048576)} MB limit.` };
    }
    if (
      item.role === "false_claim_capture" &&
      !contentType.startsWith("image/") &&
      !contentType.startsWith("video/")
    ) {
      return { ok: false, error: "Visual proof must be a screenshot, picture or video." };
    }
    const maxVideo = publicEnv.maxVideoSeconds;
    if (contentType.startsWith("video/") && item.duration_seconds !== null && item.duration_seconds > maxVideo) {
      return { ok: false, error: `"${item.original_filename}" is longer than ${maxVideo} seconds.` };
    }

    rows.push({
      ...parent,
      uploaded_by: userId,
      role: item.role,
      kind: kindForMime(contentType, item.role),
      bucket: EVIDENCE_BUCKET,
      storage_path: item.storage_path,
      original_filename: item.original_filename.slice(0, 255),
      mime_type: contentType,
      size_bytes: size,
      sha256: item.sha256,
      duration_seconds: item.duration_seconds,
      width: item.width,
      height: item.height,
    });
  }

  return { ok: true, rows };
}

/**
 * Builds n8n media references with short-lived signed URLs. Uses the admin
 * client: callers must only pass media the requesting user just registered.
 */
export async function buildMediaRefs(rows: MediaAssetRow[]): Promise<z.input<typeof mediaRef>[]> {
  if (rows.length === 0) return [];
  const ttl = serverEnv().signedUrlTtlSeconds;
  const { data, error } = await createAdminClient()
    .storage.from(EVIDENCE_BUCKET)
    .createSignedUrls(
      rows.map((r) => r.storage_path),
      ttl,
    );
  if (error || !data) throw new Error(`Could not sign media URLs: ${error?.message ?? "unknown"}`);

  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  return rows.flatMap((row, i) => {
    const signed = data[i]?.signedUrl;
    if (!signed) return [];
    return [
      {
        media_id: row.id,
        role: row.role,
        kind: row.kind,
        bucket: row.bucket,
        storage_path: row.storage_path,
        signed_url: signed,
        signed_url_expires_at: expiresAt,
        mime_type: row.mime_type,
        size_bytes: row.size_bytes,
        sha256: row.sha256,
        alt_text: row.alt_text,
      },
    ];
  });
}
