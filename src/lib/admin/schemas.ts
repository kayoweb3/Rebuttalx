import { z } from "zod";

import { NARRATIVE_CATEGORY_SLUGS } from "@/lib/constants/categories";
import { HARM_LEVELS } from "@/lib/constants/forms";
import { AFRICAN_COUNTRY_CODES, AFRICAN_REGION_SLUGS, CONTENT_LANGUAGE_CODES } from "@/lib/constants/geo";
import { CASE_STATUSES, ESCALATION_STATUSES, FEEDBACK_STATUSES } from "@/lib/constants/statuses";

const optText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : null));
const optUuid = z.union([z.literal(""), z.uuid()]).optional().transform((v) => (v ? v : null));
const optDate = z
  .union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")])
  .optional()
  .transform((v) => (v ? v : null));

export const primarySourceSchema = z.object({
  url: z.url("Each primary source needs a full URL"),
  title: z.string().trim().max(300).optional(),
  publisher: z.string().trim().max(200).optional(),
  published_at: z.string().trim().max(40).optional(),
});

/** Fact bank editor (FormData; primary_sources arrives as a JSON string). */
export const factFormSchema = z.object({
  id: optUuid,
  title: z.string().trim().min(3, "Title is required").max(200),
  topic: optText(120),
  category: z.enum(NARRATIVE_CATEGORY_SLUGS),
  verified_statement: z.string().trim().min(10, "Write the verified statement (min 10 characters)").max(5000),
  primary_sources: z
    .string()
    .transform((s, ctx) => {
      try {
        return JSON.parse(s || "[]") as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Invalid sources" });
        return z.NEVER;
      }
    })
    .pipe(z.array(primarySourceSchema).max(20)),
  effective_date: optDate,
  status: z.enum(["verified", "needs_review", "archived"]),
  tags: z
    .string()
    .optional()
    .transform((s) =>
      [...new Set((s ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20),
    ),
  source_case_ref: optText(30),
  // Pan-African scope (all optional): where the fact applies and its language.
  region: z.union([z.literal(""), z.enum(AFRICAN_REGION_SLUGS)]).optional().transform((v) => (v ? v : null)),
  country_code: z.union([z.literal(""), z.enum(AFRICAN_COUNTRY_CODES)]).optional().transform((v) => (v ? v : null)),
  language_code: z.union([z.literal(""), z.enum(CONTENT_LANGUAGE_CODES)]).optional().transform((v) => (v ? v : null)),
  location_label: optText(120),
}).superRefine((v, ctx) => {
  if (v.status === "verified" && v.primary_sources.length === 0) {
    ctx.addIssue({ code: "custom", path: ["primary_sources"], message: "Verified facts need at least one primary source" });
  }
});

export const supersedeSchema = z.object({
  id: z.uuid(),
  replacement_id: z.uuid("Choose the fact that replaces this one"),
});

export const triageEscalationSchema = z.object({
  id: z.uuid(),
  status: z.enum(ESCALATION_STATUSES),
  assigned_to: optUuid,
  resolution_notes: optText(4000),
});

export const triageFeedbackSchema = z.object({
  id: z.uuid(),
  kind: z.enum(["feedback", "inquiry"]),
  status: z.enum(FEEDBACK_STATUSES),
  assigned_to: optUuid,
  staff_response: optText(4000),
});

export const triageCaseSchema = z.object({
  id: z.uuid(),
  status: z.enum(CASE_STATUSES),
  assigned_to: optUuid,
  category: z.enum(NARRATIVE_CATEGORY_SLUGS),
  urgency: z.enum(HARM_LEVELS),
  public_visible: z.boolean(),
});

export const roleChangeSchema = z.object({
  user_id: z.uuid(),
  role: z.enum(["user", "reviewer", "admin"]),
});

export const factAssetSchema = z.object({
  fact_id: z.uuid(),
  storage_path: z.string().regex(/^facts\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/, "Invalid storage path"),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  original_filename: z.string().max(255),
  alt_text: optText(1000),
  duration_seconds: z.number().nonnegative().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
});
export type FactAssetInput = z.input<typeof factAssetSchema>;

export type AdminActionState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  savedId?: string;
};
export const initialAdminState: AdminActionState = { status: "idle" };
