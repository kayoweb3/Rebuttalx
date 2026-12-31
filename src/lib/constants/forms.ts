import type {
  FeedbackCategory,
  HarmLevel,
  InquiryCategory,
  MediaKind,
  MediaRole,
} from "@/types/database";

export const HARM_LEVEL_LABELS = {
  low: "Low: limited reach, low harm",
  medium: "Medium: spreading, moderate harm",
  high: "High: viral or targeting a group",
  critical: "Critical: risk of violence or unrest",
} as const satisfies Record<HarmLevel, string>;

export const HARM_LEVEL_SHORT = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
} as const satisfies Record<HarmLevel, string>;

export const HARM_LEVELS = Object.keys(HARM_LEVEL_LABELS) as [HarmLevel, ...HarmLevel[]];

export const FEEDBACK_CATEGORY_LABELS = {
  false_narrative_tip: "False narrative tip",
  correction_request: "Correction / nuance request",
  additional_evidence: "Additional photo / video evidence",
  source_dispute: "Source dispute",
  harassment_report: "Harassment / abuse report",
  platform_feedback: "Platform / feature feedback",
  general_feedback: "General feedback",
  other: "Other",
} as const satisfies Record<FeedbackCategory, string>;

export const FEEDBACK_CATEGORIES = Object.keys(FEEDBACK_CATEGORY_LABELS) as [
  FeedbackCategory,
  ...FeedbackCategory[],
];

export const INQUIRY_CATEGORY_LABELS = {
  media_partnership: "Media partnership",
  research: "Research collaboration",
  legal: "Legal",
  fact_checking_contributor: "Fact-checking contributor",
  case_question: "Question about a case",
  general: "General enquiry",
} as const satisfies Record<InquiryCategory, string>;

export const INQUIRY_CATEGORIES = Object.keys(INQUIRY_CATEGORY_LABELS) as [
  InquiryCategory,
  ...InquiryCategory[],
];

export const MEDIA_KIND_LABELS = {
  screenshot: "Screenshot",
  image: "Picture",
  video: "Video",
  document: "Document",
  x_thread_snapshot: "X thread snapshot",
} as const satisfies Record<MediaKind, string>;

/** Must stay in sync with the `evidence-media` bucket's allowed_mime_types (migration 001). */
export const VISUAL_PROOF_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
] as const;

export const SUPPORTING_MIME_TYPES = [
  ...VISUAL_PROOF_MIME_TYPES,
  "application/pdf",
  "text/plain",
] as const;

export type EvidenceMime = (typeof SUPPORTING_MIME_TYPES)[number];

export const MIME_EXTENSIONS: Record<EvidenceMime, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

/** Roles a signed-in user may attach (fact_bank_asset is staff-only). */
export type UserMediaRole = Exclude<MediaRole, "fact_bank_asset">;

export function kindForMime(mime: string, role: UserMediaRole): MediaKind {
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("image/")) return role === "false_claim_capture" ? "screenshot" : "image";
  return "document";
}

export const MAX_FILES = {
  visualProof: 4,
  supporting: 4,
  attachments: 4,
} as const;
