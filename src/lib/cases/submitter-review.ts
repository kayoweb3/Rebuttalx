import { z } from "zod";

/** POST /api/cases/[id]/submitter-review */
export const submitterReviewSchema = z
  .object({
    decision: z.enum(["confirmed", "changes_requested"]),
    note: z
      .string()
      .trim()
      .max(2000, "Keep the note under 2000 characters")
      .optional()
      .transform((v) => (v ? v : null)),
  })
  .refine((v) => v.decision === "confirmed" || (v.note !== null && v.note.length >= 5), {
    message: "Say what should change or what evidence you're adding (at least 5 characters).",
    path: ["note"],
  });
export type SubmitterReviewInput = z.input<typeof submitterReviewSchema>;

export type SubmitterReviewResponse =
  | { ok: true; status: "confirmed" | "changes_requested"; message: string }
  | { ok: false; error: string };

export const SUBMITTER_REVIEW_LABELS = {
  not_requested: "Not requested",
  pending_submitter: "Waiting for submitter",
  confirmed: "Submitter confirmed",
  changes_requested: "Submitter requested changes",
} as const;
