import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { CaseStatusBadge, CategoryBadge, RoleBadge, SubmitterReviewBadge } from "@/components/badges";
import { ManageBillingButton } from "@/components/billing-buttons";
import { Alert, ButtonLink, Card, Container, PageHeader, Skeleton } from "@/components/ui";
import { getAuthContext, hasRole } from "@/lib/auth";
import { getUserEntitlements, limitFor, type Entitlements, type QuotaMetric } from "@/lib/billing/entitlements";
import { SUBSCRIPTION_TIER_LABELS } from "@/lib/billing/plans";
import { FEEDBACK_CATEGORY_LABELS, INQUIRY_CATEGORY_LABELS } from "@/lib/constants/forms";
import { formatDate } from "@/lib/format";
import { SUBMITTER_REVIEW_LABELS } from "@/lib/cases/submitter-review";
import { FACT_VERDICT_LABELS } from "@/lib/constants/statuses";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";

import { ProfileForm } from "./profile-form";
import { SubmitterReviewForm } from "./submitter-review-form";

export const metadata: Metadata = { title: "My account" };

export default function AccountPage(props: PageProps<"/account">) {
  return (
    <Container className="py-12">
      <PageHeader eyebrow="Account" title="My account" />
      <Suspense fallback={null}>
        <ForbiddenNotice searchParams={props.searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <AccountContent />
      </Suspense>
    </Container>
  );
}

async function ForbiddenNotice({ searchParams }: { searchParams: PageProps<"/account">["searchParams"] }) {
  const { error, billing } = await searchParams;
  if (billing === "success") {
    return (
      <div className="mb-6">
        <Alert tone="success" title="Thanks, your payment is being confirmed">
          Your plan updates as soon as Lemon Squeezy confirms the subscription, usually within a minute. Refresh this page to see it.
        </Alert>
      </div>
    );
  }
  if (error !== "forbidden") return null;
  return (
    <div className="mb-6">
      <Alert tone="warning" title="Staff access required">
        That page is only for reviewers and admins. An admin can grant you a role if you need access.
      </Alert>
    </div>
  );
}

async function AccountContent() {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login?next=/account");
  const { user, profile } = ctx;
  const supabase = await createClient();
  const entitlements = await getUserEntitlements(user.id, await requestNow(), supabase);

  const [casesRes, escalationsRes, feedbackRes, inquiriesRes] = await Promise.all([
    supabase
      .from("cases")
      .select("id, case_ref, category, status, claim_summary, created_at, published_quote_post_url")
      .eq("submitted_by", user.id)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("escalations")
      .select("id, priority, status, harm_rationale, created_at")
      .eq("submitted_by", user.id)
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("public_feedback")
      .select("id, category, status, message, created_at")
      .eq("submitted_by", user.id)
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("inquiries")
      .select("id, category, status, subject, created_at")
      .eq("submitted_by", user.id)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  const cases = casesRes.data ?? [];

  return (
    <div className="grid gap-8 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-1">
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Profile</h2>
            <RoleBadge role={profile.role} />
          </div>
          <dl className="mt-4 space-y-1 text-sm">
            <div className="flex justify-between gap-2"><dt className="text-slate-500">Email</dt><dd className="truncate">{user.email}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-slate-500">Member since</dt><dd>{formatDate(profile.created_at)}</dd></div>
          </dl>
          <div className="mt-6 border-t border-slate-100 pt-6">
            <ProfileForm displayName={profile.display_name} xHandle={profile.x_handle} notifyOptIn={profile.notify_opt_in} />
          </div>
        </Card>
        <PlanCard ent={entitlements} />
        {hasRole(profile, "reviewer") && (
          <Card className="bg-brand-50">
            <p className="text-sm text-brand-900">
              You have <strong>{profile.role}</strong> access.
            </p>
            <div className="mt-3 flex gap-2">
              <ButtonLink href="/review" size="sm">Review queue</ButtonLink>
              <ButtonLink href="/admin" size="sm" variant="secondary">Admin</ButtonLink>
            </div>
          </Card>
        )}
      </div>

      <div className="space-y-6 lg:col-span-2">
        <Suspense fallback={<Skeleton className="h-40" />}>
          <SubmitterReviews userId={user.id} />
        </Suspense>
        <Card>
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">My rebuttal triggers ({cases.length})</h2>
            <ButtonLink href="/submit" size="sm" variant="signal">Trigger a rebuttal</ButtonLink>
          </div>
          {cases.length === 0 ? (
            <p className="mt-4 text-sm text-slate-600">You haven&apos;t submitted any narratives yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {cases.map((c) => (
                <li key={c.id} className="py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold">{c.case_ref}</span>
                    <CaseStatusBadge status={c.status} />
                    <CategoryBadge category={c.category} />
                    <span className="ml-auto text-xs text-slate-500">{formatDate(c.created_at)}</span>
                  </div>
                  <p className="mt-2 line-clamp-2 text-sm text-slate-700">{c.claim_summary}</p>
                  <div className="mt-2 flex gap-4 text-sm">
                    {c.published_quote_post_url && (
                      <a className="font-semibold text-verified-ink hover:underline" href={c.published_quote_post_url} target="_blank" rel="noopener noreferrer">
                        View published rebuttal ↗
                      </a>
                    )}
                    <Link className="text-brand-700 hover:underline" href={`/feedback?case=${c.case_ref}&type=additional_evidence`}>
                      Add evidence
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="grid gap-6 md:grid-cols-3">
          <MiniList
            title="Escalations"
            empty="None yet."
            items={(escalationsRes.data ?? []).map((e) => ({
              id: e.id,
              primary: e.harm_rationale,
              meta: `${e.priority} · ${e.status.replace(/_/g, " ")} · ${formatDate(e.created_at)}`,
            }))}
          />
          <MiniList
            title="Feedback"
            empty="None yet."
            items={(feedbackRes.data ?? []).map((f) => ({
              id: f.id,
              primary: FEEDBACK_CATEGORY_LABELS[f.category],
              meta: `${f.status.replace(/_/g, " ")} · ${formatDate(f.created_at)}`,
            }))}
          />
          <MiniList
            title="Enquiries"
            empty="None yet."
            items={(inquiriesRes.data ?? []).map((i) => ({
              id: i.id,
              primary: i.subject,
              meta: `${INQUIRY_CATEGORY_LABELS[i.category]} · ${i.status.replace(/_/g, " ")}`,
            }))}
          />
        </div>
      </div>
    </div>
  );
}

const METERS: { metric: QuotaMetric; label: string }[] = [
  { metric: "submissions", label: "Rebuttal triggers" },
  { metric: "video_uploads", label: "Video uploads" },
  { metric: "escalations", label: "Priority escalations" },
];

function PlanCard({ ent }: { ent: Entitlements }) {
  const sub = ent.subscription;
  const paidRow = sub && sub.tier !== "free";
  const lapsed = paidRow && ent.tier === "free";
  const ending = paidRow && !lapsed && (sub.cancel_at_period_end || sub.status === "canceled");
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Plan</h2>
        <span className="rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-bold text-white">{SUBSCRIPTION_TIER_LABELS[ent.tier]}</span>
      </div>
      <dl className="mt-3 space-y-1 text-sm">
        {sub && paidRow && (
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Status</dt>
            <dd className="capitalize">{lapsed ? "Expired" : sub.status.replace(/_/g, " ")}{sub.provider === "manual" ? " (complimentary)" : ""}</dd>
          </div>
        )}
        {sub?.current_period_end && paidRow && !lapsed && (
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">{ending ? "Ends on" : sub.provider === "manual" ? "Valid until" : "Renews on"}</dt>
            <dd>{formatDate(sub.current_period_end)}</dd>
          </div>
        )}
      </dl>
      {sub?.status === "past_due" && !lapsed && (
        <p className="mt-3 rounded-md bg-caution/10 p-2 text-xs text-caution-ink">Your last payment failed. Update your card under “Manage billing” to keep your plan.</p>
      )}

      <h3 className="mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500">This month ({ent.periodYm}, UTC)</h3>
      <ul className="mt-2 space-y-3">
        {METERS.map(({ metric, label }) => {
          const limit = limitFor(ent, metric);
          const used = ent.usage[metric];
          const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
          return (
            <li key={metric}>
              <div className="flex justify-between text-sm">
                <span>{label}</span>
                <span className="font-medium">{limit === null ? `${used} used · unlimited` : limit === 0 ? "Not included" : `${used} / ${limit} used`}</span>
              </div>
              {limit !== null && limit > 0 && (
                <div className="mt-1 h-1.5 rounded-full bg-slate-100" role="progressbar" aria-label={`${label} used`} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
                  <div className={`h-1.5 rounded-full ${pct >= 100 ? "bg-danger" : pct >= 80 ? "bg-caution" : "bg-brand-600"}`} style={{ width: `${pct}%` }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {ent.unlimited && <p className="mt-3 text-xs text-slate-500">Staff accounts are not limited; usage is still counted.</p>}

      <div className="mt-5 flex flex-wrap gap-2">
        {ent.tier !== "organization" && <ButtonLink href="/pricing" size="sm" variant="signal">{ent.tier === "free" ? "Upgrade" : "Compare plans"}</ButtonLink>}
        {sub && paidRow && sub.provider !== "manual" && !lapsed && <ManageBillingButton />}
      </div>
    </Card>
  );
}

/**
 * Advisory submitter check (migration 009): the owner's open cases awaiting a
 * reviewer, with what the pipeline understood. The final decision stays with
 * reviewers/admins; nothing here can approve or publish.
 */
async function SubmitterReviews({ userId }: { userId: string }) {
  const supabase = await createClient();
  const { data: cases, error } = await supabase
    .from("cases")
    .select("id, case_ref, claim_summary, target_post_url, quoted_post_id, target_post_id, submitter_review_status, submitter_notes, submitter_reviewed_at, submitter_reviewed_draft_id")
    .eq("submitted_by", userId)
    .eq("status", "awaiting_human_approval")
    .in("submitter_review_status", ["pending_submitter", "confirmed", "changes_requested"])
    .order("created_at", { ascending: false })
    .limit(5);
  if (error || !cases?.length) return null; // includes "migration 009 not applied yet"

  const items = await Promise.all(
    cases.map(async (c) => {
      const [assessment, media, preview] = await Promise.all([
        supabase.from("fact_check_assessments").select("extracted_claim, verdict, evidence_summary").eq("case_id", c.id).eq("is_current", true).maybeSingle(),
        supabase.from("media_assets").select("ocr_text, transcript").eq("case_id", c.id).eq("role", "false_claim_capture").limit(3),
        supabase.rpc("submitter_draft_preview", { p_case_id: c.id }),
      ]);
      const text = (media.data ?? []).map((m) => m.ocr_text ?? m.transcript).find(Boolean) ?? null;
      return { c, assessment: assessment.data, ocr: text, draft: preview.data?.[0] ?? null };
    }),
  );

  return (
    <Card className="ring-2 ring-brand-600/30">
      <h2 className="text-lg font-semibold">Check your case before review</h2>
      <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-brand-700">Your check · Reviewer decides</p>
      <p className="mt-1 text-sm text-slate-600">
        Tell the reviewer whether we understood your report correctly. A reviewer still makes the final decision. Nothing is published without them.
      </p>
      <ul className="mt-4 space-y-6">
        {items.map(({ c, assessment, ocr, draft }) => {
          const targetId = draft?.quoted_post_id ?? c.quoted_post_id ?? c.target_post_id;
          const targetUrl = targetId ? `https://x.com/i/status/${targetId}` : c.target_post_url;
          const stale = c.submitter_reviewed_draft_id && draft && c.submitter_reviewed_draft_id !== draft.draft_id;
          return (
            <li key={c.id} className="space-y-3 border-t border-slate-100 pt-4 first:border-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm font-semibold">{c.case_ref}</span>
                {c.submitter_review_status !== "not_requested" && (
                  <SubmitterReviewBadge status={c.submitter_review_status} label={SUBMITTER_REVIEW_LABELS[c.submitter_review_status]} />
                )}
                {stale && <span className="text-xs text-caution-ink">The draft changed since your last check.</span>}
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-semibold uppercase text-slate-500">Claim we extracted</dt>
                  <dd className="mt-1">{assessment?.extracted_claim ?? c.claim_summary}</dd>
                  {assessment && <dd className="mt-1 text-xs text-slate-500">Verdict so far: {FACT_VERDICT_LABELS[assessment.verdict]}</dd>}
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-slate-500">Text read from your capture</dt>
                  <dd className="mt-1 line-clamp-4 whitespace-pre-line text-slate-700">{ocr ? ocr.slice(0, 400) : "No text could be read."}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-slate-500">Post we will quote</dt>
                  <dd className="mt-1">
                    {targetUrl ? (
                      <a className="break-all font-semibold text-brand-700 hover:underline" href={targetUrl} target="_blank" rel="noopener noreferrer">
                        {targetId ? <>X post <span className="font-mono">{targetId}</span></> : targetUrl} ↗
                      </a>
                    ) : (
                      "Not found yet: the reviewer will confirm it."
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase text-slate-500">Draft rebuttal (not yet approved)</dt>
                  <dd className="mt-1 whitespace-pre-line rounded-lg bg-canvas p-2 ring-1 ring-line" lang={draft?.language_code && draft.language_code !== "other" ? draft.language_code : undefined}>{draft?.main_text ?? "—"}</dd>
                  {draft?.translation_note && <dd className="mt-1 text-xs text-slate-500">English: {draft.translation_note}</dd>}
                </div>
              </dl>
              {c.submitter_notes && <p className="text-xs text-slate-600">Your last note: “{c.submitter_notes}”</p>}
              <SubmitterReviewForm caseId={c.id} caseRef={c.case_ref} current={c.submitter_review_status} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function MiniList({ title, empty, items }: { title: string; empty: string; items: { id: string; primary: string; meta: string }[] }) {
  return (
    <Card className="p-5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-3">
          {items.map((i) => (
            <li key={i.id}>
              <p className="line-clamp-2 text-sm text-slate-800">{i.primary}</p>
              <p className="text-xs capitalize text-slate-500">{i.meta}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
