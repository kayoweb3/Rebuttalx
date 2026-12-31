"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { factAssetSchema, factFormSchema, supersedeSchema, type AdminActionState, type FactAssetInput } from "@/lib/admin/schemas";
import { writeAuditLog } from "@/lib/audit";
import { resolveGeo } from "@/lib/constants/geo";
import { authorizeStaff } from "@/lib/auth";
import { resolveCaseRef } from "@/lib/cases/lookup";
import { kindForMime } from "@/lib/constants/forms";
import { publicEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

const FACT_BUCKET = "fact-bank-assets" as const;
const FACT_MIME = ["image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm", "application/pdf", "text/plain"];

function denied(status: 401 | 403): AdminActionState {
  return { status: "error", message: status === 401 ? "Your session expired. Sign in again." : "Reviewer or admin role required." };
}

/** Create or update a fact (reviewer/admin; RLS fact_bank_staff_insert/update). */
export async function saveFact(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return denied(guard.status);

  const parsed = factFormSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { status: "error", message: "Please fix the highlighted fields.", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  const v = parsed.data;
  const supabase = await createClient();
  const linkedCase = await resolveCaseRef(supabase, v.source_case_ref?.toUpperCase() ?? undefined);
  if (v.source_case_ref && !linkedCase) return { status: "error", fieldErrors: { source_case_ref: ["Case not found"] } };

  const now = new Date().toISOString();
  const existing = v.id
    ? (await supabase.from("fact_bank_items").select("status, verified_at").eq("id", v.id).maybeSingle()).data
    : null;
  if (v.id && !existing) return { status: "error", message: "Fact not found." };

  const fields = {
    title: v.title,
    topic: v.topic,
    category: v.category,
    verified_statement: v.verified_statement,
    primary_sources: v.primary_sources,
    effective_date: v.effective_date,
    status: v.status,
    tags: v.tags,
    source_case_id: linkedCase?.id ?? null,
    ...resolveGeo(v),
    verified_at: v.status === "verified" ? (existing?.status === "verified" ? existing.verified_at : now) : existing?.verified_at ?? null,
    updated_by: guard.ctx.user.id,
  };

  const { data, error } = v.id
    ? await supabase.from("fact_bank_items").update(fields).eq("id", v.id).select("id, fact_ref").single()
    : await supabase.from("fact_bank_items").insert({ ...fields, created_by: guard.ctx.user.id }).select("id, fact_ref").single();
  if (error || !data) return { status: "error", message: `Could not save: ${error?.message ?? "unknown error"}` };

  await writeAuditLog({
    entity_type: "fact_bank_item",
    entity_id: data.id,
    actor_id: guard.ctx.user.id,
    actor_kind: guard.ctx.profile.role === "admin" ? "admin" : "reviewer",
    workflow_step: "fact_bank",
    action: v.id ? "fact_bank.updated" : "fact_bank.created",
    status: "success",
    details: { fact_ref: data.fact_ref, status: v.status, previous_status: existing?.status ?? null },
  });
  refresh();
  return { status: "success", message: `${data.fact_ref} saved.`, savedId: data.id };
}

export async function archiveFact(id: string): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return denied(guard.status);
  if (!z.uuid().safeParse(id).success) return { status: "error", message: "Invalid fact." };

  const supabase = await createClient();
  const { error } = await supabase.from("fact_bank_items").update({ status: "archived", updated_by: guard.ctx.user.id }).eq("id", id);
  if (error) return { status: "error", message: error.message };
  await writeAuditLog({ entity_type: "fact_bank_item", entity_id: id, actor_id: guard.ctx.user.id, actor_kind: guard.ctx.profile.role === "admin" ? "admin" : "reviewer", workflow_step: "fact_bank", action: "fact_bank.archived", status: "success" });
  refresh();
  return { status: "success", message: "Archived." };
}

export async function supersedeFact(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return denied(guard.status);
  const parsed = supersedeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { id, replacement_id } = parsed.data;
  if (id === replacement_id) return { status: "error", message: "A fact cannot supersede itself." };

  const supabase = await createClient();
  const { data: replacement } = await supabase.from("fact_bank_items").select("id, fact_ref, status").eq("id", replacement_id).maybeSingle();
  if (!replacement || replacement.status !== "verified") return { status: "error", message: "The replacement must be a verified fact." };

  const { error } = await supabase
    .from("fact_bank_items")
    .update({ status: "superseded", superseded_by: replacement_id, updated_by: guard.ctx.user.id })
    .eq("id", id);
  if (error) return { status: "error", message: error.message };
  await writeAuditLog({ entity_type: "fact_bank_item", entity_id: id, actor_id: guard.ctx.user.id, actor_kind: guard.ctx.profile.role === "admin" ? "admin" : "reviewer", workflow_step: "fact_bank", action: "fact_bank.superseded", status: "success", details: { superseded_by: replacement.fact_ref } });
  refresh();
  return { status: "success", message: `Superseded by ${replacement.fact_ref}.` };
}

/** Registers a file the browser uploaded to fact-bank-assets/facts/{factId}/… (staff storage policy). */
export async function registerFactAsset(input: FactAssetInput): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return denied(guard.status);
  const parsed = factAssetSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Invalid upload" };
  const v = parsed.data;
  if (!v.storage_path.startsWith(`facts/${v.fact_id}/`)) return { status: "error", message: "Upload path does not match the fact." };

  const supabase = await createClient();
  const { data: info, error: infoErr } = await supabase.storage.from(FACT_BUCKET).info(v.storage_path);
  if (infoErr || !info) return { status: "error", message: "Upload not found in storage. Try again." };
  const mime = (info.contentType ?? "").split(";")[0].trim().toLowerCase();
  const size = info.size ?? 0;
  if (!FACT_MIME.includes(mime)) return { status: "error", message: `Unsupported file type ${mime}.` };
  if (size <= 0 || size > publicEnv.maxUploadBytes) return { status: "error", message: "File is empty or over the size limit." };

  const { error } = await supabase.from("media_assets").insert({
    fact_bank_item_id: v.fact_id,
    uploaded_by: guard.ctx.user.id,
    role: "fact_bank_asset",
    kind: kindForMime(mime, "counterproof_evidence"),
    bucket: FACT_BUCKET,
    storage_path: v.storage_path,
    original_filename: v.original_filename,
    mime_type: mime,
    size_bytes: size,
    sha256: v.sha256,
    alt_text: v.alt_text,
    duration_seconds: v.duration_seconds,
    width: v.width,
    height: v.height,
    verification_status: "verified",
    extraction_status: "skipped",
  });
  if (error) return { status: "error", message: `Could not register the file: ${error.message}` };
  await writeAuditLog({ entity_type: "fact_bank_item", entity_id: v.fact_id, actor_id: guard.ctx.user.id, actor_kind: guard.ctx.profile.role === "admin" ? "admin" : "reviewer", workflow_step: "fact_bank", action: "fact_bank.asset_added", status: "success", details: { storage_path: v.storage_path, mime, size } });
  refresh();
  return { status: "success", message: "File attached." };
}

export async function removeFactAsset(mediaId: string): Promise<AdminActionState> {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return denied(guard.status);
  if (!z.uuid().safeParse(mediaId).success) return { status: "error", message: "Invalid file." };

  const supabase = await createClient();
  const { data: row } = await supabase.from("media_assets").select("id, bucket, storage_path, fact_bank_item_id, role").eq("id", mediaId).maybeSingle();
  if (!row || row.role !== "fact_bank_asset") return { status: "error", message: "File not found." };

  const { error } = await supabase.from("media_assets").delete().eq("id", mediaId);
  if (error) return { status: "error", message: error.message };
  await supabase.storage.from(row.bucket).remove([row.storage_path]);
  await writeAuditLog({ entity_type: "fact_bank_item", entity_id: row.fact_bank_item_id, actor_id: guard.ctx.user.id, actor_kind: guard.ctx.profile.role === "admin" ? "admin" : "reviewer", workflow_step: "fact_bank", action: "fact_bank.asset_removed", status: "success", details: { storage_path: row.storage_path } });
  refresh();
  return { status: "success", message: "File removed." };
}
