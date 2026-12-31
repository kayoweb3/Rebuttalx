"use client";

import {
  MIME_EXTENSIONS,
  SUPPORTING_MIME_TYPES,
  VISUAL_PROOF_MIME_TYPES,
  type EvidenceMime,
  type UserMediaRole,
} from "@/lib/constants/forms";
import { publicEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";
import type { UploadedMedia } from "@/lib/validation/schemas";

const BUCKET = "evidence-media";

export function allowedMimeTypes(role: UserMediaRole): readonly EvidenceMime[] {
  return role === "false_claim_capture" ? VISUAL_PROOF_MIME_TYPES : SUPPORTING_MIME_TYPES;
}

/** Returns an error message, or null when the file is acceptable. */
export function validateFile(file: File, role: UserMediaRole): string | null {
  const allowed = allowedMimeTypes(role) as readonly string[];
  if (!allowed.includes(file.type)) {
    return role === "false_claim_capture"
      ? `"${file.name}" must be a PNG, JPEG, WebP or GIF image, or an MP4, MOV or WebM video.`
      : `"${file.name}" must be an image, video, PDF or plain-text file.`;
  }
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > publicEnv.maxUploadBytes) {
    return `"${file.name}" is ${(file.size / 1048576).toFixed(1)} MB; the limit is ${Math.round(
      publicEnv.maxUploadBytes / 1048576,
    )} MB.`;
  }
  return null;
}

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

type VisualMeta = { duration_seconds: number | null; width: number | null; height: number | null };

/** Reads duration (videos) and dimensions (images/videos) locally. Never throws. */
export async function readVisualMeta(file: File): Promise<VisualMeta> {
  const empty: VisualMeta = { duration_seconds: null, width: null, height: null };
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith("video/")) {
      return await new Promise<VisualMeta>((resolve) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.onloadedmetadata = () =>
          resolve({
            duration_seconds: Number.isFinite(video.duration) ? Math.round(video.duration * 100) / 100 : null,
            width: video.videoWidth || null,
            height: video.videoHeight || null,
          });
        video.onerror = () => resolve(empty);
        video.src = url;
      });
    }
    if (file.type.startsWith("image/")) {
      return await new Promise<VisualMeta>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ duration_seconds: null, width: img.naturalWidth || null, height: img.naturalHeight || null });
        img.onerror = () => resolve(empty);
        img.src = url;
      });
    }
    return empty;
  } finally {
    // Revoke after the element has read the metadata.
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

export class UploadError extends Error {}

/**
 * Validates, hashes and uploads one file to
 * `evidence-media/{userId}/{parentId}/{uuid}.{ext}` (allowed by the
 * owner-folder storage policy), returning the descriptor the server
 * re-verifies before creating the media_assets row.
 */
export async function uploadEvidenceFile(options: {
  file: File;
  role: UserMediaRole;
  userId: string;
  parentId: string;
}): Promise<UploadedMedia> {
  const { file, role, userId, parentId } = options;
  const problem = validateFile(file, role);
  if (problem) throw new UploadError(problem);

  const meta = await readVisualMeta(file);
  if (file.type.startsWith("video/") && meta.duration_seconds !== null && meta.duration_seconds > publicEnv.maxVideoSeconds) {
    throw new UploadError(`"${file.name}" is ${Math.round(meta.duration_seconds)}s long; videos are limited to ${publicEnv.maxVideoSeconds}s. Trim it to the relevant part.`);
  }

  const sha256 = await sha256Hex(file);
  const mime = file.type as EvidenceMime;
  const path = `${userId}/${parentId}/${crypto.randomUUID()}.${MIME_EXTENSIONS[mime]}`;

  const { error } = await createClient()
    .storage.from(BUCKET)
    .upload(path, file, { contentType: mime, upsert: false, cacheControl: "3600" });
  if (error) throw new UploadError(`Upload failed for "${file.name}": ${error.message}`);

  return {
    storage_path: path,
    role,
    mime_type: mime,
    size_bytes: file.size,
    sha256,
    original_filename: file.name.slice(0, 255),
    ...meta,
  };
}

// ---------------------------------------------------------------------------
// Fact bank assets (staff only): fact-bank-assets/facts/{factId}/{uuid}.{ext}
// ---------------------------------------------------------------------------

const FACT_ASSET_MIME: Partial<Record<EvidenceMime, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "application/pdf": "pdf",
  "text/plain": "txt",
};
export const FACT_ASSET_ACCEPT = Object.keys(FACT_ASSET_MIME).join(",");

export async function uploadFactAssetFile(file: File, factId: string) {
  const ext = FACT_ASSET_MIME[file.type as EvidenceMime];
  if (!ext) throw new UploadError(`"${file.name}": use PNG, JPEG, WebP, MP4, WebM, PDF or TXT.`);
  if (file.size === 0 || file.size > publicEnv.maxUploadBytes) {
    throw new UploadError(`"${file.name}" must be between 1 byte and ${Math.round(publicEnv.maxUploadBytes / 1048576)} MB.`);
  }
  const meta = await readVisualMeta(file);
  const sha256 = await sha256Hex(file);
  const path = `facts/${factId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await createClient()
    .storage.from("fact-bank-assets")
    .upload(path, file, { contentType: file.type, upsert: false, cacheControl: "3600" });
  if (error) throw new UploadError(`Upload failed for "${file.name}": ${error.message}`);
  return { storage_path: path, sha256, original_filename: file.name.slice(0, 255), ...meta };
}
