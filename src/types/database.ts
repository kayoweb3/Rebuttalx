/**
 * Database types for supabase/migrations/001 + 002 + 003.
 *
 * Hand-maintained until the Supabase project is linked. Once it is, replace
 * with generated types and keep the convenience aliases at the bottom:
 *   npx supabase gen types typescript --project-id "$SUPABASE_PROJECT_REF" > src/types/database.ts
 *
 * Relationships are left empty, so embedded selects (joins) are not type-inferred yet.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

// ---------------------------------------------------------------------------
// Enums (mirror Postgres enums exactly)
// ---------------------------------------------------------------------------

export type NarrativeCategory =
  | "public-safety-unrest"
  | "politics-governance"
  | "economy-cost-of-living"
  | "health-public-services"
  | "manipulated-media"
  | "viral-rumors-community";

export type UserRole = "user" | "reviewer" | "admin";

export type CaseStatus =
  | "new_triggered"
  | "media_claim_analyzed"
  | "target_resolved_pending_verification"
  | "fact_checking_in_progress"
  | "awaiting_human_approval"
  | "approved_for_quote_post"
  | "quote_post_published"
  | "rejected_no_rebuttal";

export type HitlStatus =
  | "pending_review"
  | "approved"
  | "edited_and_approved"
  | "rejected"
  | "needs_more_evidence";

export type PublicationStatus =
  | "queued"
  | "uploading_media"
  | "posted_quote_post"
  | "partially_posted_thread"
  | "failed_quote_restricted";

export type FactVerdict = "false" | "misleading" | "out_of_context" | "unverified" | "true_nuanced";

export type MediaRole = "false_claim_capture" | "counterproof_evidence" | "fact_bank_asset";

export type MediaKind = "screenshot" | "image" | "video" | "document" | "x_thread_snapshot";

export type TriggerSource = "website_trigger" | "x_monitor";
export type HarmLevel = "low" | "medium" | "high" | "critical";
export type FactStatus = "verified" | "needs_review" | "archived" | "superseded";
export type EscalationStatus = "open" | "triaging" | "in_progress" | "resolved" | "dismissed";
export type FeedbackCategory =
  | "false_narrative_tip"
  | "correction_request"
  | "additional_evidence"
  | "source_dispute"
  | "harassment_report"
  | "platform_feedback"
  | "general_feedback"
  | "other";
export type FeedbackStatus = "new" | "in_review" | "responded" | "resolved" | "dismissed";
export type InquiryCategory =
  | "media_partnership"
  | "research"
  | "legal"
  | "fact_checking_contributor"
  | "case_question"
  | "general";
export type LogStatus = "success" | "skipped" | "failed";

// CHECK-constrained text columns
export type ResolutionMethod = "user_url" | "user_id" | "ocr_match" | "video_match" | "manual" | "x_monitor";
export type CapturedVia = "website_trigger" | "x_monitor" | "manual";
export type FallbackMode = "none" | "reply" | "standalone_with_archive";
export type ExtractionStatus = "pending" | "processing" | "completed" | "failed" | "skipped";
export type VerificationStatus = "unverified" | "verified" | "suspected_manipulated" | "rejected";
export type StorageBucket = "evidence-media" | "fact-bank-assets";
export type ActorKind = "user" | "reviewer" | "admin" | "n8n" | "system";

// Pan-African scope (migration 008)
export type AfricanRegion = "west-africa" | "east-africa" | "southern-africa" | "north-africa" | "central-africa" | "pan-african";
export type ContentLanguage = "en" | "fr" | "ar" | "pt" | "sw" | "ha" | "yo" | "ig" | "am" | "zu" | "other";
/** Region/country/language/timezone metadata on cases, escalations and fact_bank_items. */
export type GeoColumns = {
  region: AfricanRegion | null;
  country_code: string | null;
  location_label: string | null;
  language_code: ContentLanguage | null;
  timezone: string | null;
};

// Submitter review (migration 009): advisory, never a publishing gate.
export type SubmitterReviewStatus = "not_requested" | "pending_submitter" | "confirmed" | "changes_requested";

// Billing (migration 004)
export type SubscriptionTier = "free" | "pro" | "organization";
export type SubscriptionStatus = "active" | "trialing" | "past_due" | "canceled" | "incomplete";
export type BillingProvider = "lemonsqueezy" | "stripe" | "manual";
export type BillingInterval = "monthly" | "annual";

// ---------------------------------------------------------------------------
// Row types
// ---------------------------------------------------------------------------

type Timestamps = { created_at: string; updated_at: string };

export type ProfileRow = Timestamps & {
  id: string;
  display_name: string | null;
  x_handle: string | null;
  role: UserRole;
  notify_opt_in: boolean;
};

export type XPostRow = Timestamps & {
  id: string;
  x_post_id: string;
  conversation_id: string | null;
  parent_x_post_id: string | null;
  quoted_x_post_id: string | null;
  author_id: string | null;
  author_handle: string | null;
  author_name: string | null;
  post_text: string | null;
  lang: string | null;
  created_at_x: string | null;
  metrics: Json;
  metrics_captured_at: string | null;
  media_urls: Json;
  source_url: string | null;
  captured_via: CapturedVia;
  cluster_key: string | null;
  is_quote_restricted: boolean;
  is_deleted: boolean;
  rebuttal_published: boolean;
  rebuttal_x_post_id: string | null;
  captured_at: string;
};

export type CaseRow = Timestamps & GeoColumns & {
  id: string;
  case_ref: string;
  submitted_by: string | null;
  trigger_source: TriggerSource;
  category: NarrativeCategory;
  status: CaseStatus;
  urgency: HarmLevel;
  urgency_score: number | null;
  claim_summary: string;
  counterproof_text: string | null;
  counterproof_sources: Json;
  target_post_url: string | null;
  target_post_id: string | null;
  target_author_handle: string | null;
  resolved_x_post_id: string | null;
  resolution_method: ResolutionMethod | null;
  resolution_candidates: Json;
  quoted_post_id: string | null;
  published_quote_post_id: string | null;
  published_quote_post_url: string | null;
  published_at: string | null;
  public_visible: boolean;
  related_case_id: string | null;
  last_n8n_execution_id: string | null;
  closed_at: string | null;
  assigned_to: string | null; // migration 003
  submitter_review_status: SubmitterReviewStatus;
  submitter_notes: string | null;
  submitter_reviewed_at: string | null;
  submitter_reviewed_draft_id: string | null;
};

export type FactBankItemRow = Timestamps & GeoColumns & {
  id: string;
  fact_ref: string;
  title: string;
  topic: string | null;
  category: NarrativeCategory;
  verified_statement: string;
  primary_sources: Json;
  effective_date: string | null;
  verified_at: string | null;
  status: FactStatus;
  superseded_by: string | null;
  source_case_id: string | null;
  tags: string[];
  search_vector: unknown; // generated tsvector; never written
  created_by: string | null;
  updated_by: string | null;
};

export type FactCheckAssessmentRow = {
  id: string;
  case_id: string;
  version: number;
  is_current: boolean;
  extracted_claim: string;
  counterproof_evaluation: string | null;
  verdict: FactVerdict;
  confidence: number | null;
  evidence_summary: string | null;
  citations: Json;
  fact_bank_item_ids: string[];
  evidence_gap: boolean;
  generated_by: "ai" | "human";
  model: string | null;
  n8n_execution_id: string | null;
  created_by: string | null;
  created_at: string;
};

export type RebuttalDraftRow = Timestamps & {
  id: string;
  case_id: string;
  version: number;
  parent_draft_id: string | null;
  assessment_id: string | null;
  quoted_post_id: string | null;
  x_post_ref: string | null;
  main_text: string;
  thread_replies: Json;
  attached_media_ids: string[];
  author_kind: "ai" | "human";
  hitl_status: HitlStatus;
  reviewer_id: string | null;
  reviewer_notes: string | null;
  decided_at: string | null;
  fallback_mode: FallbackMode;
  archive_media_id: string | null;
  publication_status: PublicationStatus | null;
  published_x_post_id: string | null;
  published_thread_ids: string[];
  published_url: string | null;
  published_at: string | null;
  publish_error: Json | null;
  n8n_execution_id: string | null;
  created_by: string | null;
  /** Language the draft is written in (migration 008). */
  language_code: ContentLanguage | null;
  /** English gloss for reviewers when the draft isn't in English. */
  translation_note: string | null;
};

export type EscalationRow = Timestamps & GeoColumns & {
  id: string;
  case_id: string | null;
  submitted_by: string;
  narrative_reference: string | null;
  x_url: string | null;
  location_region: string | null;
  city: string | null;
  observed_spread: string | null;
  harm_rationale: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  contact_handle: string | null;
  priority: HarmLevel;
  status: EscalationStatus;
  assigned_to: string | null;
  resolution_notes: string | null;
  resolved_at: string | null;
};

export type PublicFeedbackRow = Timestamps & {
  id: string;
  case_id: string | null;
  rebuttal_draft_id: string | null;
  submitted_by: string;
  category: FeedbackCategory;
  rating: number | null;
  message: string;
  contact_email: string | null;
  assigned_to: string | null;
  status: FeedbackStatus;
  staff_response: string | null;
  resolved_at: string | null;
};

export type InquiryRow = Timestamps & {
  id: string;
  submitted_by: string;
  category: InquiryCategory;
  case_id: string | null;
  contact_name: string;
  contact_email: string;
  organization: string | null;
  subject: string;
  message: string;
  status: FeedbackStatus;
  assigned_to: string | null;
  staff_response: string | null;
  resolved_at: string | null;
};

export type MediaAssetRow = Timestamps & {
  id: string;
  case_id: string | null;
  x_post_ref: string | null;
  fact_bank_item_id: string | null;
  escalation_id: string | null;
  feedback_id: string | null;
  uploaded_by: string | null;
  role: MediaRole;
  kind: MediaKind;
  bucket: StorageBucket;
  storage_path: string;
  original_filename: string | null;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  sha256: string | null;
  phash: string | null;
  alt_text: string | null;
  extraction_status: ExtractionStatus;
  ocr_text: string | null;
  transcript: string | null;
  frame_notes: Json;
  extracted_x_clues: Json;
  manipulation_flags: Json;
  verification_status: VerificationStatus;
};

export type AuditWorkflowLogRow = {
  id: number;
  event_id: string | null;
  case_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  actor_id: string | null;
  actor_kind: ActorKind;
  n8n_execution_id: string | null;
  n8n_workflow: string | null;
  workflow_step: string | null;
  action: string;
  status: LogStatus;
  x_api_endpoint: string | null;
  x_api_calls: number;
  x_api_cost_usd: number | null;
  details: Json;
  error_message: string | null;
  created_at: string;
};

export type SubscriptionRow = Timestamps & {
  id: string;
  profile_id: string;
  tier: SubscriptionTier;
  status: SubscriptionStatus;
  provider: BillingProvider;
  billing_interval: BillingInterval | null;
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
  /** Lemon Squeezy variant id. */
  plan_code: string | null;
  provider_updated_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  manual_note: string | null;
  granted_by: string | null;
};

export type UsageCounterRow = Timestamps & {
  profile_id: string;
  /** UTC calendar month, `YYYY-MM`. */
  period_ym: string;
  submissions: number;
  video_uploads: number;
  escalations: number;
};

export type RateLimitCounterRow = {
  bucket: string;
  subject: string;
  window_start: string;
  hits: number;
};

export type NotificationKind = "case_received" | "case_published" | "case_rejected" | "case_needs_evidence" | "case_review_requested";
export type NotificationStatus = "pending" | "sent" | "failed" | "skipped";

export type NotificationRow = Timestamps & {
  id: string;
  profile_id: string;
  case_id: string | null;
  kind: NotificationKind;
  status: NotificationStatus;
  dedupe_key: string;
  payload: Json;
  attempts: number;
  provider_message_id: string | null;
  skip_reason: string | null;
  last_error: string | null;
  sent_at: string | null;
};

export type BillingEventRow = {
  id: string;
  provider: BillingProvider;
  event_key: string;
  event_type: string;
  profile_id: string | null;
  outcome: "applied" | "ignored";
  details: Json;
  created_at: string;
};

// ---------------------------------------------------------------------------
// Insert / Update derivation
// ---------------------------------------------------------------------------

/** `R` are required on insert; everything else has a DB default or is nullable. */
type InsertOf<Row, R extends keyof Row> = Pick<Row, R> & Partial<Omit<Row, R>>;

type TableDef<Row, Insert, Update = Partial<Row>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      profiles: TableDef<ProfileRow, InsertOf<ProfileRow, "id">>;
      x_posts: TableDef<XPostRow, InsertOf<XPostRow, "x_post_id">>;
      cases: TableDef<CaseRow, InsertOf<CaseRow, "category" | "claim_summary">>;
      fact_bank_items: TableDef<
        FactBankItemRow,
        Omit<InsertOf<FactBankItemRow, "title" | "category" | "verified_statement">, "search_vector">,
        Partial<Omit<FactBankItemRow, "search_vector">>
      >;
      fact_check_assessments: TableDef<
        FactCheckAssessmentRow,
        InsertOf<FactCheckAssessmentRow, "case_id" | "extracted_claim" | "verdict">
      >;
      rebuttal_drafts: TableDef<RebuttalDraftRow, InsertOf<RebuttalDraftRow, "case_id" | "main_text">>;
      escalations: TableDef<EscalationRow, InsertOf<EscalationRow, "harm_rationale">>;
      public_feedback: TableDef<PublicFeedbackRow, InsertOf<PublicFeedbackRow, "category" | "message">>;
      inquiries: TableDef<
        InquiryRow,
        InsertOf<InquiryRow, "category" | "contact_name" | "contact_email" | "subject" | "message">
      >;
      media_assets: TableDef<
        MediaAssetRow,
        InsertOf<MediaAssetRow, "role" | "kind" | "bucket" | "storage_path" | "mime_type" | "size_bytes">
      >;
      subscriptions: TableDef<SubscriptionRow, Omit<InsertOf<SubscriptionRow, "profile_id">, "id">>;
      usage_counters: TableDef<UsageCounterRow, InsertOf<UsageCounterRow, "profile_id" | "period_ym">>;
      billing_events: TableDef<
        BillingEventRow,
        Omit<InsertOf<BillingEventRow, "provider" | "event_key" | "event_type" | "outcome">, "id">
      >;
      notifications: TableDef<NotificationRow, Omit<InsertOf<NotificationRow, "profile_id" | "kind" | "dedupe_key">, "id">>;
      rate_limit_counters: TableDef<RateLimitCounterRow, InsertOf<RateLimitCounterRow, "bucket" | "subject" | "window_start">>;
      audit_workflow_logs: TableDef<
        AuditWorkflowLogRow,
        Omit<InsertOf<AuditWorkflowLogRow, "action" | "status">, "id">,
        Partial<Omit<AuditWorkflowLogRow, "id">>
      >;
    };
    Views: { [_ in never]: never };
    Functions: {
      current_user_role: { Args: Record<string, never>; Returns: UserRole };
      is_staff: { Args: Record<string, never>; Returns: boolean };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      case_is_public: { Args: { p_case_id: string }; Returns: boolean };
      owns_case: { Args: { p_case_id: string }; Returns: boolean };
      media_is_public: { Args: { p_media_id: string }; Returns: boolean };
      storage_object_is_public: { Args: { p_bucket: string; p_name: string }; Returns: boolean };
      /** service_role only. Returns {ok, period_ym, submissions, video_uploads, escalations}. */
      consume_quota: {
        Args: {
          p_profile_id: string;
          p_submissions: number;
          p_video_uploads: number;
          p_escalations: number;
          p_max_submissions: number | null;
          p_max_video_uploads: number | null;
          p_max_escalations: number | null;
        };
        Returns: Json;
      };
      /** service_role only (migration 005). Returns {allowed, hits, retry_after}. */
      rate_limit_hit: {
        Args: { p_bucket: string; p_subject: string; p_window_seconds: number; p_limit: number };
        Returns: Json;
      };
      /** service_role only (migration 006). Lists unreferenced user uploads (≥ 6 h old). */
      list_orphan_uploads: {
        Args: { p_bucket: string; p_older_than_seconds: number; p_limit: number };
        Returns: { name: string; size_bytes: number; created_at: string }[];
      };
      /** Case owner only (migration 009): latest draft's public text. */
      submitter_draft_preview: {
        Args: { p_case_id: string };
        Returns: {
          draft_id: string;
          version: number;
          main_text: string;
          thread_replies: Json;
          language_code: ContentLanguage | null;
          translation_note: string | null;
          quoted_post_id: string | null;
          hitl_status: HitlStatus;
          created_at: string;
        }[];
      };
      /** Case owner only (migration 009): the only submitter write path. */
      submit_case_review: {
        Args: { p_case_id: string; p_decision: SubmitterReviewStatus; p_note: string | null };
        Returns: Json;
      };
      /** service_role only. */
      release_quota: {
        Args: { p_profile_id: string; p_period_ym: string; p_submissions: number; p_video_uploads: number; p_escalations: number };
        Returns: undefined;
      };
    };
    Enums: {
      narrative_category: NarrativeCategory;
      user_role: UserRole;
      case_status: CaseStatus;
      hitl_status: HitlStatus;
      publication_status: PublicationStatus;
      fact_verdict: FactVerdict;
      media_role: MediaRole;
      media_kind: MediaKind;
      trigger_source: TriggerSource;
      harm_level: HarmLevel;
      fact_status: FactStatus;
      escalation_status: EscalationStatus;
      feedback_category: FeedbackCategory;
      feedback_status: FeedbackStatus;
      log_status: LogStatus;
      inquiry_category: InquiryCategory;
      subscription_tier: SubscriptionTier;
      subscription_status: SubscriptionStatus;
      billing_provider: BillingProvider;
      billing_interval: BillingInterval;
      notification_kind: NotificationKind;
      african_region: AfricanRegion;
      submitter_review_status: SubmitterReviewStatus;
      content_language: ContentLanguage;
      notification_status: NotificationStatus;
    };
    CompositeTypes: { [_ in never]: never };
  };
};

// Convenience aliases
type PublicTables = Database["public"]["Tables"];
export type Tables<T extends keyof PublicTables> = PublicTables[T]["Row"];
export type TablesInsert<T extends keyof PublicTables> = PublicTables[T]["Insert"];
export type TablesUpdate<T extends keyof PublicTables> = PublicTables[T]["Update"];

export type Profile = ProfileRow;
export type Case = CaseRow;
export type XPost = XPostRow;
export type MediaAsset = MediaAssetRow;
export type FactCheckAssessment = FactCheckAssessmentRow;
export type RebuttalDraft = RebuttalDraftRow;
export type FactBankItem = FactBankItemRow;
export type Escalation = EscalationRow;
export type PublicFeedback = PublicFeedbackRow;
export type Inquiry = InquiryRow;
export type AuditWorkflowLog = AuditWorkflowLogRow;
export type Subscription = SubscriptionRow;
export type UsageCounter = UsageCounterRow;
