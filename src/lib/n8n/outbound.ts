import "server-only";

import { randomUUID } from "node:crypto";

import { publicEnv, serverEnv } from "@/lib/env";
import { buildMediaRefs } from "@/lib/media/server";
import { CONTRACT_VERSION, caseIntakeEvent, rebuttalDecisionEvent } from "@/lib/n8n/contracts";
import { dispatchToN8n, type DispatchResult } from "@/lib/n8n/dispatch";
import type { Case, Json, MediaAsset, RebuttalDraft } from "@/types/database";

type SourceLinkJson = { url: string; title?: string; note?: string };

/**
 * Builders for the two case-level Next.js → n8n events. The original send
 * (trigger route, /review) and the staff "Re-send to n8n" action both use
 * these, so a resend is byte-for-byte the same contract as the first attempt.
 * Each call gets a fresh `event_id`.
 */

function threadOf(value: Json): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function sourcesOf(value: Json): SourceLinkJson[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((s) =>
    s && typeof s === "object" && !Array.isArray(s) && typeof s.url === "string"
      ? [{ url: s.url, ...(typeof s.title === "string" ? { title: s.title } : {}), ...(typeof s.note === "string" ? { note: s.note } : {}) }]
      : [],
  );
}

/** `case.intake` for a committed case and its media rows. */
export async function sendCaseIntake(caseRow: Case, mediaRows: MediaAsset[], notifyOptIn: boolean): Promise<DispatchResult> {
  const env = serverEnv();
  if (caseRow.trigger_source !== "website_trigger" || !caseRow.submitted_by) {
    return { status: "failed", httpStatus: null, error: "Only website-triggered cases with a submitter have an intake event" };
  }
  try {
    const configured = Boolean(env.n8n.intakeUrl && env.n8n.outboundSecret);
    return await dispatchToN8n({
      url: env.n8n.intakeUrl,
      secret: env.n8n.outboundSecret,
      schema: caseIntakeEvent,
      event: {
        event: "case.intake",
        contract_version: CONTRACT_VERSION,
        event_id: randomUUID(),
        occurred_at: new Date().toISOString(),
        data: {
          case_id: caseRow.id,
          case_ref: caseRow.case_ref,
          trigger_source: "website_trigger",
          category: caseRow.category,
          urgency: caseRow.urgency,
          claim_summary: caseRow.claim_summary,
          counterproof: { text: caseRow.counterproof_text ?? "", sources: sourcesOf(caseRow.counterproof_sources) },
          target: {
            post_url: caseRow.target_post_url,
            post_id: caseRow.target_post_id,
            author_handle: caseRow.target_author_handle,
          },
          media: configured ? await buildMediaRefs(mediaRows) : [],
          submitter: { profile_id: caseRow.submitted_by, notify_opt_in: notifyOptIn },
          geo: {
            region: caseRow.region,
            country_code: caseRow.country_code,
            language_code: caseRow.language_code,
            timezone: caseRow.timezone,
            location_label: caseRow.location_label,
          },
          callbacks: {
            status_url: `${publicEnv.siteUrl}/api/webhooks/n8n/status`,
            report_url: `${publicEnv.siteUrl}/api/webhooks/n8n/report`,
          },
        },
      },
    });
  } catch (err) {
    return { status: "failed", httpStatus: null, error: err instanceof Error ? err.message : "Could not prepare the n8n payload" };
  }
}

/**
 * `rebuttal.decision` from a decided draft row (the row is the source of truth:
 * target, text, thread, media, fallback and archive all come from it).
 * `mediaRows` must contain the draft's attached and archive media.
 */
export async function sendDecision(
  caseRow: Pick<Case, "id" | "case_ref">,
  draft: RebuttalDraft,
  mediaRows: MediaAsset[],
  reviewerRole: "reviewer" | "admin",
): Promise<DispatchResult> {
  const env = serverEnv();
  try {
    if (draft.hitl_status === "pending_review" || !draft.reviewer_id || !draft.decided_at) {
      return { status: "failed", httpStatus: null, error: "Draft has not been decided" };
    }
    const approving = draft.hitl_status === "approved" || draft.hitl_status === "edited_and_approved";
    const configured = Boolean(env.n8n.hitlDecisionUrl && env.n8n.outboundSecret);
    const attachedIds = draft.attached_media_ids.filter((id) => id !== draft.archive_media_id);
    const attached = configured && approving ? await buildMediaRefs(mediaRows.filter((m) => attachedIds.includes(m.id))) : [];
    const archiveRow = draft.archive_media_id ? mediaRows.find((m) => m.id === draft.archive_media_id) : undefined;
    const archive = configured && approving && archiveRow ? ((await buildMediaRefs([archiveRow]))[0] ?? null) : null;

    return await dispatchToN8n({
      url: env.n8n.hitlDecisionUrl,
      secret: env.n8n.outboundSecret,
      schema: rebuttalDecisionEvent,
      event: {
        event: "rebuttal.decision",
        contract_version: CONTRACT_VERSION,
        event_id: randomUUID(),
        occurred_at: new Date().toISOString(),
        data: {
          case_id: caseRow.id,
          case_ref: caseRow.case_ref,
          draft_id: draft.id,
          draft_version: draft.version,
          decision: draft.hitl_status,
          reviewer: { profile_id: draft.reviewer_id, role: reviewerRole },
          decided_at: draft.decided_at,
          reviewer_notes: draft.reviewer_notes,
          publish: approving
            ? {
                quoted_post_id: draft.quoted_post_id,
                main_text: draft.main_text,
                thread_replies: threadOf(draft.thread_replies),
                media: attached,
                fallback_mode: draft.fallback_mode,
                archive_media: archive,
              }
            : null,
        },
      },
    });
  } catch (err) {
    return { status: "failed", httpStatus: null, error: err instanceof Error ? err.message : "Could not build the publish payload" };
  }
}
