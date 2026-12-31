"use server";

import { headers } from "next/headers";
import { z } from "zod";

import { writeAuditLog } from "@/lib/audit";
import { resolveCaseRef } from "@/lib/cases/lookup";
import { guardSubmission } from "@/lib/security/guard";
import { clientIp } from "@/lib/security/rate-limit";
import { TURNSTILE_FIELD } from "@/lib/security/turnstile";
import { createClient } from "@/lib/supabase/server";
import { inquiryFormSchema, type FormState } from "@/lib/validation/schemas";

export async function createInquiry(_prev: FormState, formData: FormData): Promise<FormState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: "Please sign in to send an enquiry." };

  const parsed = inquiryFormSchema.safeParse({
    category: formData.get("category"),
    contact_name: formData.get("contact_name"),
    contact_email: formData.get("contact_email"),
    organization: formData.get("organization") ?? undefined,
    subject: formData.get("subject"),
    message: formData.get("message"),
    case_ref: formData.get("case_ref") ?? undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: "Please fix the highlighted fields.", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  const v = parsed.data;

  const guard = await guardSubmission("inquiry", { userId: user.id, ip: clientIp(await headers()), captchaToken: formData.get(TURNSTILE_FIELD) });
  if (!guard.ok) return { status: "error", message: guard.error };

  const linkedCase = await resolveCaseRef(supabase, v.case_ref);
  if (v.case_ref && !linkedCase) {
    return { status: "error", fieldErrors: { case_ref: ["We couldn't find that case. Check the reference or leave it blank."] } };
  }

  const { data, error } = await supabase
    .from("inquiries")
    .insert({
      submitted_by: user.id,
      category: v.category,
      case_id: linkedCase?.id ?? null,
      contact_name: v.contact_name,
      contact_email: v.contact_email,
      organization: v.organization ?? null,
      subject: v.subject,
      message: v.message,
    })
    .select("id")
    .single();

  if (error || !data) {
    console.error("[contact] insert failed", error?.message);
    return { status: "error", message: "Could not send your enquiry. Please try again." };
  }

  await writeAuditLog({
    case_id: linkedCase?.id ?? null,
    entity_type: "inquiry",
    entity_id: data.id,
    actor_id: user.id,
    actor_kind: "user",
    workflow_step: "contact",
    action: "inquiry.created",
    status: "success",
    details: { category: v.category },
  });

  return { status: "success", message: "Thanks. Your enquiry was received and the team will reply by email." };
}
