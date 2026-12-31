import { z } from "zod";

import { FALLBACK_MODES } from "@/lib/constants/statuses";
import { parseXStatusUrl } from "@/lib/validation/schemas";

const optionalPostId = z
  .union([z.literal(""), z.string().trim().regex(/^\d{1,25}$/, "X post IDs are numbers")])
  .optional()
  .transform((v) => (v ? v : null));

const optionalXUrl = z
  .union([
    z.literal(""),
    z.url("Enter a full URL").refine((v) => parseXStatusUrl(v) !== null, "Enter an X post link like https://x.com/user/status/123"),
  ])
  .optional()
  .transform((v) => (v ? v : null));

export const DECISIONS = ["approved", "edited_and_approved", "rejected", "needs_more_evidence"] as const;
export type Decision = (typeof DECISIONS)[number];

export const reviewDecisionSchema = z
  .object({
    case_id: z.uuid(),
    draft_id: z.uuid(),
    decision: z.enum(DECISIONS),
    main_text: z.string().trim().min(1, "The rebuttal text cannot be empty").max(4000),
    thread_replies: z.array(z.string().trim().min(1, "Remove empty thread replies").max(4000)).max(5, "At most 5 thread replies"),
    attached_media_ids: z.array(z.uuid()).max(4, "At most 4 media attachments"),
    quoted_post_id: optionalPostId,
    target_override_url: optionalXUrl,
    fallback_mode: z.enum(FALLBACK_MODES),
    archive_media_id: z.uuid().nullable(),
    reviewer_notes: z.string().trim().max(2000).optional().transform((v) => (v ? v : null)),
  })
  .superRefine((v, ctx) => {
    const sendsBack = v.decision === "rejected" || v.decision === "needs_more_evidence";
    if (sendsBack && (!v.reviewer_notes || v.reviewer_notes.length < 5)) {
      ctx.addIssue({ code: "custom", path: ["reviewer_notes"], message: "Explain the decision for the submitter and the pipeline (min 5 characters)" });
    }
    if (!sendsBack) {
      const hasTarget = Boolean(v.quoted_post_id || v.target_override_url);
      if (!hasTarget && v.fallback_mode !== "standalone_with_archive") {
        ctx.addIssue({ code: "custom", path: ["quoted_post_id"], message: "Confirm the target X post, or choose the standalone-with-archive fallback" });
      }
      if (v.fallback_mode === "standalone_with_archive" && !v.archive_media_id) {
        ctx.addIssue({ code: "custom", path: ["archive_media_id"], message: "Pick the archived capture the standalone post will reference" });
      }
    }
  });

export type ReviewDecisionInput = z.input<typeof reviewDecisionSchema>;

export type ReviewDecisionResult =
  | { ok: true; message: string; dispatch: "sent" | "skipped" | "failed"; newVersion: number | null }
  | { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> };
