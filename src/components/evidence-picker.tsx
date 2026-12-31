"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { UserMediaRole } from "@/lib/constants/forms";
import { allowedMimeTypes, uploadEvidenceFile, UploadError, validateFile } from "@/lib/media/client-upload";
import type { UploadedMedia } from "@/lib/validation/schemas";

import { cx } from "./ui";

export type PickedFile = { file: File; role: UserMediaRole };

function formatBytes(bytes: number): string {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function Thumb({ file }: { file: File }) {
  const imgRef = useRef<HTMLImageElement>(null);
  const isImage = file.type.startsWith("image/");

  // Sync a local blob URL onto the <img> (an external resource), revoking it on change.
  useEffect(() => {
    if (!isImage || !imgRef.current) return;
    const objectUrl = URL.createObjectURL(file);
    imgRef.current.src = objectUrl;
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, isImage]);

  if (isImage) {
    // eslint-disable-next-line @next/next/no-img-element -- local blob preview, not optimizable
    return <img ref={imgRef} alt="" className="size-12 rounded object-cover ring-1 ring-slate-200" />;
  }
  const label = file.type.startsWith("video/") ? "VIDEO" : file.type === "application/pdf" ? "PDF" : "FILE";
  return <span className="grid size-12 place-items-center rounded bg-slate-100 text-[10px] font-bold text-slate-500">{label}</span>;
}

/**
 * File chooser with client-side MIME/size validation and previews. Files stay
 * local until the parent form calls `useEvidenceUpload().uploadAll()`.
 */
export function EvidencePicker({
  role,
  label,
  description,
  max,
  files,
  onChange,
  error,
  required,
  disabled,
  allowVideo = true,
}: {
  role: UserMediaRole;
  label: string;
  description?: string;
  max: number;
  files: File[];
  onChange: (files: File[]) => void;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** False when the user's plan has no video allowance left (the server enforces it too). */
  allowVideo?: boolean;
}) {
  const inputId = useId();
  const [rejections, setRejections] = useState<string[]>([]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const problems: string[] = [];
    const accepted: File[] = [];
    for (const file of Array.from(list)) {
      const problem =
        !allowVideo && file.type.startsWith("video/")
          ? `${file.name}: video uploads aren't available on your current plan. See /pricing.`
          : validateFile(file, role);
      if (problem) problems.push(problem);
      else if (!files.some((f) => f.name === file.name && f.size === file.size)) accepted.push(file);
    }
    const next = [...files, ...accepted];
    if (next.length > max) problems.push(`You can attach up to ${max} files here.`);
    setRejections(problems);
    onChange(next.slice(0, max));
  }

  const accept = allowedMimeTypes(role)
    .filter((m) => allowVideo || !m.startsWith("video/"))
    .join(",");

  return (
    <div className="space-y-2">
      <div className="text-sm font-medium text-slate-800">
        {label}
        {required ? <span className="text-danger-ink"> *</span> : <span className="font-normal text-slate-500"> (optional)</span>}
      </div>
      {description && <p className="text-xs text-slate-500">{description}</p>}
      <label
        htmlFor={inputId}
        className={cx(
          "flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-6 text-center text-sm transition-colors",
          error ? "border-danger/60 bg-danger/5" : "border-slate-300 bg-slate-50 hover:border-brand-600 hover:bg-brand-50/50",
          (disabled || files.length >= max) && "pointer-events-none opacity-60",
        )}
      >
        <span className="font-semibold text-brand-700">Choose files</span>
        <span className="mt-1 text-xs text-slate-500">
          {role === "false_claim_capture" ? "PNG, JPEG, WebP, GIF, MP4, MOV, WebM" : "Images, videos, PDF or TXT"} · up to {max} files
        </span>
        <input
          id={inputId}
          type="file"
          multiple
          accept={accept}
          className="sr-only"
          disabled={disabled || files.length >= max}
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {files.length > 0 && (
        <ul className="space-y-2">
          {files.map((file, i) => (
            <li key={`${file.name}-${file.size}`} className="flex items-center gap-3 rounded-lg bg-white p-2 ring-1 ring-slate-200">
              <Thumb file={file} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{file.name}</p>
                <p className="text-xs text-slate-500">{file.type || "unknown"} · {formatBytes(file.size)}</p>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(files.filter((_, j) => j !== i))}
                className="rounded px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                aria-label={`Remove ${file.name}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {[...rejections, ...(error ? [error] : [])].map((msg) => (
        <p key={msg} className="text-xs font-medium text-danger-ink" role="alert">
          {msg}
        </p>
      ))}
    </div>
  );
}

/**
 * Uploads picked files to `evidence-media/{userId}/{parentId}/…`. Already
 * uploaded files are cached per File object, so a retry after a server
 * error does not upload them twice.
 */
export function useEvidenceUpload(userId: string) {
  const cache = useRef(new WeakMap<File, UploadedMedia>());
  const [progress, setProgress] = useState<string | null>(null);

  const uploadAll = useCallback(
    async (picked: PickedFile[], parentId: string): Promise<UploadedMedia[]> => {
      const results: UploadedMedia[] = [];
      try {
        for (const [i, { file, role }] of picked.entries()) {
          const cached = cache.current.get(file);
          if (cached && cached.role === role && cached.storage_path.startsWith(`${userId}/${parentId}/`)) {
            results.push(cached);
            continue;
          }
          setProgress(`Hashing & uploading ${i + 1} of ${picked.length}: ${file.name}`);
          const uploaded = await uploadEvidenceFile({ file, role, userId, parentId });
          cache.current.set(file, uploaded);
          results.push(uploaded);
        }
        return results;
      } catch (err) {
        throw err instanceof UploadError ? err : new UploadError("Upload failed. Check your connection and try again.");
      } finally {
        setProgress(null);
      }
    },
    [userId],
  );

  return { uploadAll, progress };
}

/** Placeholder descriptors so forms can run the full zod schema before uploading. */
export function placeholderMedia(picked: PickedFile[]): UploadedMedia[] {
  return picked.map(({ file, role }) => ({
    storage_path: "pending",
    role,
    mime_type: file.type as UploadedMedia["mime_type"],
    size_bytes: Math.max(1, file.size),
    sha256: "0".repeat(64),
    original_filename: file.name.slice(0, 255),
    duration_seconds: null,
    width: null,
    height: null,
  }));
}
