import "server-only";

import { after } from "next/server";

import { publicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json, NotificationKind, NotificationRow } from "@/types/database";

import { sendEmail } from "./provider";
import { renderEmail } from "./templates";
import { unsubscribeUrl } from "./unsubscribe";

/** Attempts per email (first send + 2 retries by the daily cron). */
export const MAX_ATTEMPTS = 3;
/** Older undelivered rows are abandoned rather than sent late. */
const MAX_AGE_MS = 72 * 3600_000;

type Db = ReturnType<typeof createAdminClient>;

export type QueueInput = {
  kind: NotificationKind;
  caseId: string;
  /** Unique per intended email, e.g. `case_published:<case_id>`. */
  dedupeKey: string;
  /** Small, non-PII template data (reviewer note). */
  payload?: Record<string, Json>;
};

/**
 * Records an email to the case's submitter (durable, inside the request) and
 * sends it after the response. Never throws and never blocks the caller on
 * the mail provider. Duplicate dedupe keys are ignored, so replayed events
 * don't send twice. Call only after the triggering action was authorized
 * (it uses the admin client).
 */
export async function queueSubmitterEmail(input: QueueInput): Promise<void> {
  try {
    const db = createAdminClient();
    const { data: c } = await db.from("cases").select("id, submitted_by").eq("id", input.caseId).maybeSingle();
    if (!c?.submitted_by) return; // x_monitor cases have no submitter
    const { data: rows, error } = await db
      .from("notifications")
      .upsert(
        { profile_id: c.submitted_by, case_id: c.id, kind: input.kind, dedupe_key: input.dedupeKey, payload: input.payload ?? {} },
        { onConflict: "dedupe_key", ignoreDuplicates: true },
      )
      .select("id");
    if (error) {
      console.error("[notify] queue failed", input.kind, error.message);
      return;
    }
    const id = rows?.[0]?.id;
    if (id) after(() => deliverNotification(id));
  } catch (err) {
    console.error("[notify] queue failed", input.kind, err instanceof Error ? err.message : err);
  }
}

async function finish(db: Db, id: string, patch: Partial<NotificationRow>): Promise<void> {
  const { error } = await db.from("notifications").update(patch).eq("id", id);
  if (error) console.error("[notify] status update failed", id, error.message);
}

/** Sends one queued email. Safe to call concurrently: an optimistic claim on `attempts` lets only one caller send. */
export async function deliverNotification(id: string): Promise<NotificationRow["status"] | "claimed_elsewhere" | "missing"> {
  const db = createAdminClient();
  const { data: row } = await db.from("notifications").select("*").eq("id", id).maybeSingle();
  if (!row) return "missing";
  if (row.status === "sent" || row.status === "skipped" || row.attempts >= MAX_ATTEMPTS) return row.status;

  const { data: claimed } = await db
    .from("notifications")
    .update({ attempts: row.attempts + 1 })
    .eq("id", id)
    .eq("attempts", row.attempts)
    .in("status", ["pending", "failed"])
    .select("id");
  if (!claimed?.length) return "claimed_elsewhere";

  const [{ data: profile }, { data: c }] = await Promise.all([
    db.from("profiles").select("notify_opt_in").eq("id", row.profile_id).maybeSingle(),
    row.case_id ? db.from("cases").select("case_ref, claim_summary, published_quote_post_url").eq("id", row.case_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (!profile?.notify_opt_in) {
    await finish(db, id, { status: "skipped", skip_reason: "opted_out" });
    return "skipped";
  }
  if (!c) {
    await finish(db, id, { status: "skipped", skip_reason: "case_missing" });
    return "skipped";
  }
  // The address is read at send time and never stored.
  const { data: auth } = await db.auth.admin.getUserById(row.profile_id);
  const to = auth?.user?.email;
  if (!to) {
    await finish(db, id, { status: "skipped", skip_reason: "no_email" });
    return "skipped";
  }

  const payload = (row.payload && typeof row.payload === "object" && !Array.isArray(row.payload) ? row.payload : {}) as Record<string, Json>;
  const unsub = unsubscribeUrl(row.profile_id);
  const email = renderEmail({
    kind: row.kind,
    siteUrl: publicEnv.siteUrl,
    caseRef: c.case_ref,
    claimSummary: c.claim_summary,
    publishedUrl: c.published_quote_post_url,
    reviewerNote: typeof payload.reviewer_note === "string" ? payload.reviewer_note : null,
    unsubscribeUrl: unsub,
  });
  const result = await sendEmail({
    to,
    ...email,
    idempotencyKey: `tg247-notification-${row.id}`,
    headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  });

  if (result.ok) {
    await finish(db, id, { status: "sent", sent_at: new Date().toISOString(), provider_message_id: result.messageId, last_error: null });
    return "sent";
  }
  if ("notConfigured" in result) {
    // Don't send stale emails once a provider is configured later.
    await finish(db, id, { status: "skipped", skip_reason: "email_not_configured" });
    return "skipped";
  }
  await finish(db, id, {
    status: "failed",
    last_error: result.error,
    ...(result.retryable ? {} : { attempts: MAX_ATTEMPTS }),
  });
  return "failed";
}

/**
 * Daily cron: delivers rows whose after() send never ran (pending > 10 min)
 * and retries retryable failures, up to MAX_ATTEMPTS, for 72 h.
 */
export async function retryNotifications(now: Date, limit = 50): Promise<{ checked: number; sent: number; failed: number; skipped: number }> {
  const db = createAdminClient();
  const since = new Date(now.getTime() - MAX_AGE_MS).toISOString();
  const staleBefore = new Date(now.getTime() - 10 * 60_000).toISOString();
  const { data } = await db
    .from("notifications")
    .select("id, status, updated_at")
    .in("status", ["pending", "failed"])
    .lt("attempts", MAX_ATTEMPTS)
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(limit);
  const due = (data ?? []).filter((r) => r.status === "failed" || r.updated_at < staleBefore);
  const tally = { checked: due.length, sent: 0, failed: 0, skipped: 0 };
  for (const r of due) {
    const s = await deliverNotification(r.id);
    if (s === "sent") tally.sent++;
    else if (s === "failed") tally.failed++;
    else if (s === "skipped") tally.skipped++;
  }
  return tally;
}
