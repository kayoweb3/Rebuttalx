/**
 * Next.js <-> n8n webhook contracts (contract version "2026-12-01").
 * Source of truth for the JSON documented in CLAUDE.md. Any change here must be
 * mirrored in CLAUDE.md and the n8n workflows, and bump CONTRACT_VERSION for
 * breaking changes.
 */
import { z } from "zod";

import { NARRATIVE_CATEGORY_SLUGS } from "@/lib/constants/categories";
import { AFRICAN_REGION_SLUGS, CONTENT_LANGUAGE_CODES } from "@/lib/constants/geo";
import {
  CASE_STATUSES,
  FACT_VERDICTS,
  HITL_STATUSES,
  PUBLICATION_STATUSES,
} from "@/lib/constants/statuses";

export const CONTRACT_VERSION = "2026-12-01";

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

const uuid = z.uuid();
const isoDate = z.iso.datetime({ offset: true });
const xPostId = z.string().regex(/^[0-9]{1,25}$/, "X post IDs are numeric strings");
const xHandle = z.string().regex(/^@?[A-Za-z0-9_]{1,15}$/);

export const narrativeCategory = z.enum(NARRATIVE_CATEGORY_SLUGS);
export const caseStatus = z.enum(CASE_STATUSES);
export const hitlStatus = z.enum(HITL_STATUSES);
export const publicationStatus = z.enum(PUBLICATION_STATUSES);
export const factVerdict = z.enum(FACT_VERDICTS);
export const harmLevel = z.enum(["low", "medium", "high", "critical"]);
export const mediaRole = z.enum(["false_claim_capture", "counterproof_evidence", "fact_bank_asset"]);
export const mediaKind = z.enum(["screenshot", "image", "video", "document", "x_thread_snapshot"]);
export const logStatus = z.enum(["success", "skipped", "failed"]);
export const fallbackMode = z.enum(["none", "reply", "standalone_with_archive"]);
export const resolutionMethod = z.enum(["user_url", "user_id", "ocr_match", "video_match", "manual", "x_monitor"]);

export const africanRegion = z.enum(AFRICAN_REGION_SLUGS);
export const contentLanguage = z.enum(CONTENT_LANGUAGE_CODES);
/** ISO 3166-1 alpha-2 (format only; the UI offers the 55 AU member states). */
export const countryCode = z.string().regex(/^[A-Z]{2}$/, "ISO 3166-1 alpha-2 country code");

/**
 * Pan-African metadata (migration 008). Every field may be null: unspecified
 * never blocks intake. Not PII: no addresses, only region/country/language.
 */
export const geoContext = z.object({
  region: africanRegion.nullable(),
  country_code: countryCode.nullable(),
  language_code: contentLanguage.nullable(),
  timezone: z.string().max(64).nullable(),
  location_label: z.string().max(120).nullable(),
});

export const sourceLink = z.object({
  url: z.url(),
  title: z.string().max(300).optional(),
  note: z.string().max(1000).optional(),
});

/** Media reference handed to n8n. Binaries are fetched via short-lived signed URLs only. */
export const mediaRef = z.object({
  media_id: uuid,
  role: mediaRole,
  kind: mediaKind,
  bucket: z.enum(["evidence-media", "fact-bank-assets"]),
  storage_path: z.string(),
  signed_url: z.url(),
  signed_url_expires_at: isoDate,
  mime_type: z.string(),
  size_bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  alt_text: z.string().max(1000).nullable().optional(),
});

export const xPostSnapshot = z.object({
  x_post_id: xPostId,
  conversation_id: xPostId.nullable(),
  author_id: z.string().nullable(),
  author_handle: z.string().nullable(),
  author_name: z.string().nullable().optional(),
  post_text: z.string().nullable(),
  created_at_x: isoDate.nullable(),
  parent_x_post_id: xPostId.nullable().optional(),
  metrics: z
    .object({
      like_count: z.number().int().nonnegative().optional(),
      repost_count: z.number().int().nonnegative().optional(),
      reply_count: z.number().int().nonnegative().optional(),
      quote_count: z.number().int().nonnegative().optional(),
      impression_count: z.number().int().nonnegative().optional(),
    })
    .default({}),
  media_urls: z.array(z.url()).default([]),
  source_url: z.url().nullable(),
  is_quote_restricted: z.boolean().default(false),
  is_deleted: z.boolean().default(false),
});

/** Every webhook body (both directions) uses this envelope. */
function envelope<E extends string, D extends z.ZodType>(event: E, data: D) {
  return z.object({
    event: z.literal(event),
    contract_version: z.literal(CONTRACT_VERSION),
    event_id: uuid, // idempotency key; receivers must dedupe
    occurred_at: isoDate,
    data,
  });
}

// ---------------------------------------------------------------------------
// Next.js -> n8n
// ---------------------------------------------------------------------------

/** 1. Intake trigger: POST N8N_WEBHOOK_INTAKE_URL */
export const caseIntakeEvent = envelope(
  "case.intake",
  z.object({
    case_id: uuid,
    case_ref: z.string(),
    trigger_source: z.enum(["website_trigger", "x_monitor"]),
    category: narrativeCategory,
    urgency: harmLevel,
    claim_summary: z.string(),
    counterproof: z.object({ text: z.string(), sources: z.array(sourceLink) }),
    target: z.object({
      post_url: z.url().nullable(),
      post_id: xPostId.nullable(),
      author_handle: xHandle.nullable(),
    }),
    media: z.array(mediaRef).min(1),
    submitter: z.object({ profile_id: uuid, notify_opt_in: z.boolean() }),
    /** Where and in what language the narrative circulates (drafting + fact ranking). */
    geo: geoContext,
    callbacks: z.object({ status_url: z.url(), report_url: z.url() }),
  }),
);

/** 2. HITL decision / publish trigger: POST N8N_WEBHOOK_HITL_DECISION_URL */
export const rebuttalDecisionEvent = envelope(
  "rebuttal.decision",
  z
    .object({
      case_id: uuid,
      case_ref: z.string(),
      draft_id: uuid,
      draft_version: z.number().int().positive(),
      decision: hitlStatus.exclude(["pending_review"]),
      reviewer: z.object({ profile_id: uuid, role: z.enum(["reviewer", "admin"]) }),
      decided_at: isoDate,
      reviewer_notes: z.string().nullable(),
      /** Present ONLY when decision is approved / edited_and_approved. */
      publish: z
        .object({
          quoted_post_id: xPostId.nullable(), // null only with fallback 'standalone_with_archive'
          main_text: z.string().min(1),
          thread_replies: z.array(z.string().min(1)).max(5),
          media: z.array(mediaRef).max(4),
          fallback_mode: fallbackMode,
          archive_media: mediaRef.nullable(),
        })
        .nullable(),
    })
    .refine(
      (d) =>
        (d.decision === "approved" || d.decision === "edited_and_approved") === (d.publish !== null),
      { message: "publish block is required for approved decisions and forbidden otherwise" },
    )
    .refine((d) => !d.publish || d.publish.quoted_post_id !== null || d.publish.fallback_mode === "standalone_with_archive", {
      message: "quoted_post_id may be null only with fallback_mode standalone_with_archive",
      path: ["publish", "quoted_post_id"],
    })
    .refine((d) => !d.publish || d.publish.fallback_mode !== "standalone_with_archive" || d.publish.archive_media !== null, {
      message: "standalone_with_archive requires archive_media",
      path: ["publish", "archive_media"],
    }),
);

/** 3a. Escalation created: POST N8N_WEBHOOK_ESCALATION_URL */
export const escalationCreatedEvent = envelope(
  "escalation.created",
  z.object({
    escalation_id: uuid,
    case_id: uuid.nullable(),
    case_ref: z.string().nullable(),
    priority: harmLevel,
    location_region: z.string().nullable(),
    city: z.string().nullable(),
    observed_spread: z.string().nullable(),
    harm_rationale: z.string(),
    x_url: z.url().nullable(),
    media: z.array(mediaRef),
    geo: geoContext,
    /** Contact details are NOT sent; n8n notifies staff, who read PII in /admin. */
    submitter: z.object({ profile_id: uuid }),
  }),
);

/**
 * 3c. Submitter reviewed their case: POST N8N_WEBHOOK_SUBMITTER_REVIEW_URL
 * (optional; staff alert only). Advisory context for reviewers: it never
 * approves or publishes anything, and is never sent to the HITL decision URL.
 */
export const submitterReviewedEvent = envelope(
  "case.submitter_reviewed",
  z.object({
    case_id: uuid,
    case_ref: z.string(),
    draft_id: uuid,
    draft_version: z.number().int().positive(),
    submitter_review_status: z.enum(["confirmed", "changes_requested"]),
    /** The submitter's own note to reviewers (no contact details are added). */
    note: z.string().max(2000).nullable(),
    submitter: z.object({ profile_id: uuid }),
  }),
);

/** 3b. Feedback created: POST N8N_WEBHOOK_FEEDBACK_URL */
export const feedbackCreatedEvent = envelope(
  "feedback.created",
  z.object({
    feedback_id: uuid,
    case_id: uuid.nullable(),
    case_ref: z.string().nullable(),
    rebuttal_draft_id: uuid.nullable(),
    category: z.enum([
      "false_narrative_tip",
      "correction_request",
      "additional_evidence",
      "source_dispute",
      "harassment_report",
      "platform_feedback",
      "general_feedback",
      "other",
    ]),
    rating: z.number().int().min(1).max(5).nullable(),
    message: z.string(),
    media: z.array(mediaRef),
    submitter: z.object({ profile_id: uuid }),
  }),
);

// ---------------------------------------------------------------------------
// n8n -> Next.js  (POST /api/webhooks/n8n/status and /api/webhooks/n8n/report)
// ---------------------------------------------------------------------------

const execMeta = {
  case_id: uuid,
  n8n_execution_id: z.string(),
  n8n_workflow: z.string(),
};

export const caseStatusUpdatedEvent = envelope(
  "case.status_updated",
  z.object({ ...execMeta, status: caseStatus, step: z.string(), note: z.string().nullable() }),
);

export const caseAnalysisCompletedEvent = envelope(
  "case.analysis_completed",
  z.object({
    ...execMeta,
    media_results: z.array(
      z.object({
        media_id: uuid,
        extraction_status: z.enum(["completed", "failed", "skipped"]),
        ocr_text: z.string().nullable(),
        transcript: z.string().nullable(),
        frame_notes: z.array(z.object({ t_seconds: z.number().nonnegative(), note: z.string() })),
        extracted_x_clues: z.object({
          handle: z.string().nullable(),
          snippet: z.string().nullable(),
          posted_at: z.string().nullable(),
          post_id_candidates: z.array(xPostId),
        }),
        manipulation_flags: z.record(z.string(), z.unknown()),
        phash: z.string().nullable(),
        width: z.number().int().positive().nullable(),
        height: z.number().int().positive().nullable(),
        duration_seconds: z.number().nonnegative().nullable(),
      }),
    ),
    category_suggestion: narrativeCategory.nullable(),
    urgency_score: z.number().int().min(0).max(100).nullable(),
    /** Optional (older workflows omit them). Detected language fills an unset cases.language_code; country is logged only. */
    detected_language: contentLanguage.nullable().optional(),
    country_suggestion: countryCode.nullable().optional(),
  }),
);

export const caseTargetResolvedEvent = envelope(
  "case.target_resolved",
  z.object({
    ...execMeta,
    resolution_method: resolutionMethod,
    /** null when no confident match; reviewer must pick from candidates. */
    x_post: xPostSnapshot.nullable(),
    candidates: z.array(
      z.object({ x_post_id: xPostId, score: z.number().min(0).max(1), reason: z.string() }),
    ),
  }),
);

export const caseAssessmentReadyEvent = envelope(
  "case.assessment_ready",
  z.object({
    ...execMeta,
    assessment: z.object({
      extracted_claim: z.string(),
      counterproof_evaluation: z.string(),
      verdict: factVerdict,
      confidence: z.number().min(0).max(1),
      evidence_summary: z.string(),
      citations: z.array(
        z.object({
          url: z.url().nullable(),
          title: z.string(),
          quote: z.string().nullable(),
          fact_bank_item_id: uuid.nullable(),
        }),
      ),
      fact_bank_item_ids: z.array(uuid),
      evidence_gap: z.boolean(),
      model: z.string(),
    }),
    /** null when verdict does not warrant a rebuttal (e.g. true_nuanced). */
    draft: z
      .object({
        quoted_post_id: xPostId.nullable(),
        main_text: z.string().min(1),
        thread_replies: z.array(z.string().min(1)).max(5),
        /** Draft language (same as the false post). Optional for older workflows. */
        language_code: contentLanguage.nullable().optional(),
        /** English gloss of main_text + replies for reviewers, when language_code isn't 'en'. */
        translation_note: z.string().max(4000).nullable().optional(),
        attached_media_ids: z.array(uuid).max(4),
      })
      .nullable(),
  }),
);

export const publicationUpdatedEvent = envelope(
  "publication.updated",
  z.object({
    ...execMeta,
    draft_id: uuid,
    publication_status: publicationStatus,
    quoted_post_id: xPostId.nullable(),
    published_x_post_id: xPostId.nullable(),
    published_thread_ids: z.array(xPostId),
    published_url: z.url().nullable(),
    published_at: isoDate.nullable(),
    fallback_used: fallbackMode,
    error: z
      .object({ code: z.string(), message: z.string(), x_status: z.number().int().nullable() })
      .nullable(),
  }),
);

export const xMonitorDiscoveredEvent = envelope(
  "x_monitor.discovered",
  z.object({
    n8n_execution_id: z.string(),
    n8n_workflow: z.string(),
    cluster_key: z.string(),
    suggested_category: narrativeCategory,
    urgency: harmLevel,
    claim_summary: z.string().min(10),
    posts: z.array(xPostSnapshot).min(1).max(50),
    /** Optional scoping from the monitor query tag / dominant post language. */
    region: africanRegion.nullable().optional(),
    country_code: countryCode.nullable().optional(),
    language_code: contentLanguage.nullable().optional(),
    /** Monitor harm/engagement score 0–100 (stored as cases.urgency_score). */
    urgency_score: z.number().int().min(0).max(100).nullable().optional(),
  }),
);

export const workflowLogEvent = envelope(
  "workflow.log",
  z.object({
    entries: z
      .array(
        z.object({
          case_id: uuid.nullable(),
          entity_type: z.string().nullable(),
          entity_id: uuid.nullable(),
          n8n_execution_id: z.string(),
          n8n_workflow: z.string(),
          workflow_step: z.string(),
          action: z.string(),
          status: logStatus,
          x_api_endpoint: z.string().nullable(),
          x_api_calls: z.number().int().nonnegative(),
          x_api_cost_usd: z.number().nonnegative().nullable(),
          details: z.record(z.string(), z.unknown()),
          error_message: z.string().nullable(),
        }),
      )
      .min(1)
      .max(100),
  }),
);

/** POST /api/webhooks/n8n/status accepts any of these. */
export const statusCallbackEvent = z.discriminatedUnion("event", [
  caseStatusUpdatedEvent,
  caseAnalysisCompletedEvent,
  caseTargetResolvedEvent,
  caseAssessmentReadyEvent,
  publicationUpdatedEvent,
  xMonitorDiscoveredEvent,
  workflowLogEvent,
]);

export const reportType = z.enum([
  "daily_rebuttal_trend",
  "weekly_narrative_category",
  "media_archive_storage",
  "hitl_approval_turnaround",
  "x_publication_outreach",
  "feedback_escalation",
]);

/** POST /api/webhooks/n8n/report */
export const reportGeneratedEvent = envelope(
  "report.generated",
  z.object({
    n8n_execution_id: z.string(),
    report_type: reportType,
    period: z.object({ start: isoDate, end: isoDate }),
    metrics: z.record(z.string(), z.number()),
    summary_markdown: z.string(),
    storage_path: z.string().nullable(),
  }),
);

/** POST /api/webhooks/n8n/callback accepts every n8n -> Next.js event. */
export const callbackEvent = z.discriminatedUnion("event", [
  caseStatusUpdatedEvent,
  caseAnalysisCompletedEvent,
  caseTargetResolvedEvent,
  caseAssessmentReadyEvent,
  publicationUpdatedEvent,
  xMonitorDiscoveredEvent,
  workflowLogEvent,
  reportGeneratedEvent,
]);

/**
 * POST /api/webhooks/n8n/budget: n8n asks before every X API call batch.
 * Counts come from audit_workflow_logs (x_api_calls), so the budget is shared
 * by all workflows. Not deduplicated: it is a read-only check.
 */
export const xBudgetCheckEvent = envelope(
  "x_budget.check",
  z.object({
    n8n_workflow: z.string(),
    kind: z.enum(["read", "post"]),
    requested: z.number().int().min(1).max(100),
  }),
);

export const xBudgetResponse = z.object({
  ok: z.literal(true),
  kind: z.enum(["read", "post"]),
  allowed: z.boolean(),
  used: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
  resets_at: isoDate,
});

/**
 * POST /api/webhooks/n8n/lookup: the X monitor asks which fetched post IDs are
 * already stored, BEFORE scoring/clustering (costs no X credits). Read-only,
 * not deduplicated.
 */
export const xPostsLookupEvent = envelope(
  "x_posts.lookup",
  z.object({
    n8n_workflow: z.string(),
    x_post_ids: z.array(xPostId).min(1).max(500),
  }),
);

export const xPostsLookupResponse = z.object({
  ok: z.literal(true),
  /** Already in x_posts (skip: the stored row is the source of truth). */
  known: z.array(xPostId),
  /** Subset of `known` that RebuttalX has already rebutted. */
  rebutted: z.array(xPostId),
});

/** Standard response from either side. */
export const webhookAck = z.object({
  ok: z.boolean(),
  event_id: uuid,
  duplicate: z.boolean().optional(),
  execution_id: z.string().optional(),
  error: z.string().optional(),
});

export type CaseIntakeEvent = z.infer<typeof caseIntakeEvent>;
export type RebuttalDecisionEvent = z.infer<typeof rebuttalDecisionEvent>;
export type EscalationCreatedEvent = z.infer<typeof escalationCreatedEvent>;
export type FeedbackCreatedEvent = z.infer<typeof feedbackCreatedEvent>;
export type StatusCallbackEvent = z.infer<typeof statusCallbackEvent>;
export type ReportGeneratedEvent = z.infer<typeof reportGeneratedEvent>;
export type CallbackEvent = z.infer<typeof callbackEvent>;
export type XBudgetResponse = z.infer<typeof xBudgetResponse>;
export type XPostsLookupResponse = z.infer<typeof xPostsLookupResponse>;
export type WebhookAck = z.infer<typeof webhookAck>;
