/**
 * zod schemas for user-facing forms and the trigger API. Shared by Client
 * Components (early feedback) and the server (authoritative validation).
 */
import { z } from "zod";

import { NARRATIVE_CATEGORY_SLUGS } from "@/lib/constants/categories";
import { AFRICAN_COUNTRY_CODES, AFRICAN_REGION_SLUGS, CONTENT_LANGUAGE_CODES } from "@/lib/constants/geo";
import {
  FEEDBACK_CATEGORIES,
  HARM_LEVELS,
  INQUIRY_CATEGORIES,
  MAX_FILES,
  SUPPORTING_MIME_TYPES,
} from "@/lib/constants/forms";

/** Trims; empty string becomes undefined (HTML forms send "" for blank inputs). */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

const requiredText = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be at most ${max} characters`);

/** "" (nothing chosen) → null, so an unspecified choice never blocks a submission. */
const optionalChoice = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.literal(""), z.enum(values)])
    .nullish()
    .transform((v) => (v ? v : null));

/** Region / country / language for cases and escalations (migration 008). All optional. */
export const geoInputShape = {
  region: optionalChoice(AFRICAN_REGION_SLUGS),
  country_code: optionalChoice(AFRICAN_COUNTRY_CODES),
  language_code: optionalChoice(CONTENT_LANGUAGE_CODES),
  location_label: optionalText(120),
};

const optionalEmail = z
  .union([z.literal(""), z.email("Enter a valid email address")])
  .optional()
  .transform((v) => (v ? v : undefined));

export const caseRefSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^TG-\d{6}-\d{5,}$/, "Case references look like TG-261213-00042");

const optionalCaseRef = z
  .union([z.literal(""), caseRefSchema])
  .optional()
  .transform((v) => (v ? v : undefined));

const X_HOSTS = new Set(["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com", "mobile.x.com"]);

/** Parses https://x.com/{handle}/status/{id}. Returns null when it is not an X status URL. */
export function parseXStatusUrl(raw: string): { handle: string; postId: string } | null {
  try {
    const url = new URL(raw);
    if (!X_HOSTS.has(url.hostname.toLowerCase())) return null;
    const match = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{1,25})/);
    return match ? { handle: match[1], postId: match[2] } : null;
  } catch {
    return null;
  }
}

export const xHandleSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/^@/, ""))
  .pipe(z.string().regex(/^[A-Za-z0-9_]{1,15}$/, "X handles are 1–15 letters, digits or underscores"));

const optionalXHandle = z
  .union([z.literal(""), xHandleSchema])
  .optional()
  .transform((v) => (v ? v : undefined));

const optionalXUrl = z
  .union([
    z.literal(""),
    z
      .url("Enter a full URL")
      .refine((v) => parseXStatusUrl(v) !== null, "Enter an X post link like https://x.com/user/status/123"),
  ])
  .optional()
  .transform((v) => (v ? v : undefined));

const optionalPostId = z
  .union([z.literal(""), z.string().trim().regex(/^\d{1,25}$/, "X post IDs are numbers")])
  .optional()
  .transform((v) => (v ? v : undefined));

// ---------------------------------------------------------------------------
// Uploaded media descriptor (file already in Storage; server re-verifies)
// ---------------------------------------------------------------------------

export const uploadedMediaSchema = z.object({
  storage_path: z
    .string()
    .min(1)
    .max(512)
    .refine((p) => !p.includes("..") && !p.startsWith("/"), "Invalid storage path"),
  role: z.enum(["false_claim_capture", "counterproof_evidence"]),
  mime_type: z.enum(SUPPORTING_MIME_TYPES),
  size_bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  original_filename: z.string().max(255),
  duration_seconds: z.number().nonnegative().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
});
export type UploadedMedia = z.infer<typeof uploadedMediaSchema>;

export const sourceLinkInputSchema = z.object({
  url: z.url("Each source needs a full URL (https://…)"),
  title: optionalText(300),
  note: optionalText(1000),
});

// ---------------------------------------------------------------------------
// POST /api/rebuttals/trigger
// ---------------------------------------------------------------------------

export const triggerRequestSchema = z
  .object({
    case_id: z.uuid(),
    category: z.enum(NARRATIVE_CATEGORY_SLUGS),
    urgency: z.enum(HARM_LEVELS),
    claim_summary: requiredText(10, 2000, "Narrative summary"),
    counterproof_text: requiredText(10, 4000, "Counterproof fact"),
    context_notes: optionalText(900),
    sources: z.array(sourceLinkInputSchema).max(10),
    target_post_url: optionalXUrl,
    target_post_id: optionalPostId,
    target_author_handle: optionalXHandle,
    notify_opt_in: z.boolean(),
    ...geoInputShape,
    media: z.array(uploadedMediaSchema).min(1).max(MAX_FILES.visualProof + MAX_FILES.supporting),
  })
  .superRefine((v, ctx) => {
    const proofs = v.media.filter((m) => m.role === "false_claim_capture");
    if (proofs.length === 0) {
      ctx.addIssue({ code: "custom", path: ["media"], message: "Upload at least one screenshot, picture or video of the false post" });
    }
    if (proofs.some((m) => !m.mime_type.startsWith("image/") && !m.mime_type.startsWith("video/"))) {
      ctx.addIssue({ code: "custom", path: ["media"], message: "Visual proof must be an image or video" });
    }
    if (v.sources.length === 0 && !v.context_notes) {
      ctx.addIssue({ code: "custom", path: ["sources"], message: "Add at least one source link or context note supporting your counterproof" });
    }
  });
export type TriggerRequest = z.infer<typeof triggerRequestSchema>;

export type TriggerResponse =
  | {
      ok: true;
      case_id: string;
      case_ref: string;
      dispatch: "sent" | "skipped" | "failed";
    }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

// ---------------------------------------------------------------------------
// Escalation / feedback (server actions with uploaded media)
// ---------------------------------------------------------------------------

export const escalationInputSchema = z.object({
  escalation_id: z.uuid(),
  case_ref: optionalCaseRef,
  narrative_reference: optionalText(500),
  x_url: optionalXUrl,
  location_region: optionalText(120),
  city: optionalText(120),
  observed_spread: optionalText(500),
  harm_rationale: requiredText(10, 4000, "Reason for escalation"),
  priority: z.enum(["medium", "high", "critical"]),
  region: geoInputShape.region,
  country_code: geoInputShape.country_code,
  language_code: geoInputShape.language_code,
  contact_name: optionalText(120),
  contact_email: optionalEmail,
  contact_phone: optionalText(40),
  contact_handle: optionalXHandle,
  media: z.array(uploadedMediaSchema).max(MAX_FILES.attachments),
});
export type EscalationInput = z.input<typeof escalationInputSchema>;

export const feedbackInputSchema = z.object({
  feedback_id: z.uuid(),
  case_ref: optionalCaseRef,
  category: z.enum(FEEDBACK_CATEGORIES),
  rating: z.number().int().min(1).max(5).nullable(),
  message: requiredText(1, 4000, "Message"),
  contact_email: optionalEmail,
  media: z.array(uploadedMediaSchema).max(MAX_FILES.attachments),
});
export type FeedbackInput = z.input<typeof feedbackInputSchema>;

/** Result shape returned by media-bearing server actions. */
export type ActionResult =
  | { ok: true; message: string; reference?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

// ---------------------------------------------------------------------------
// FormData-based forms (useActionState)
// ---------------------------------------------------------------------------

export const inquiryFormSchema = z.object({
  category: z.enum(INQUIRY_CATEGORIES),
  contact_name: requiredText(1, 120, "Name"),
  contact_email: z.email("Enter a valid email address"),
  organization: optionalText(200),
  subject: requiredText(3, 200, "Subject"),
  message: requiredText(10, 4000, "Message"),
  case_ref: optionalCaseRef,
});

export const profileFormSchema = z.object({
  display_name: optionalText(80),
  x_handle: optionalXHandle,
  notify_opt_in: z.boolean(),
});

export const loginFormSchema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
  next: z.string().optional(),
});

export const signupFormSchema = z.object({
  display_name: optionalText(80),
  email: z.email("Enter a valid email address"),
  password: z.string().min(8, "Use at least 8 characters").max(72),
  next: z.string().optional(),
});

/** Generic state for useActionState forms. */
export type FormState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

export const initialFormState: FormState = { status: "idle" };

/** Only allow same-origin relative redirects (prevents open redirects). */
export function safeNextPath(next: string | null | undefined, fallback = "/account"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return fallback;
  }
  return next;
}
