import Link from "next/link";
import { Suspense } from "react";

import { CaseStatusBadge, UrgencyBadge } from "@/components/badges";
import { Skeleton, cx } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { FEEDBACK_CATEGORY_LABELS, INQUIRY_CATEGORY_LABELS } from "@/lib/constants/forms";
import { CASE_STATUS_TRANSITIONS } from "@/lib/constants/statuses";
import { formatDateTime } from "@/lib/format";
import { listStaff } from "@/lib/review/queries";
import { createClient } from "@/lib/supabase/server";
import type { CaseStatus } from "@/types/database";

import { CaseTriageForm, EscalationTriageForm, FeedbackTriageForm, ResendForm, type StaffOption } from "./triage-forms";

export const metadata = { title: "Triage" };

const TABS = [
  { key: "escalations", label: "Escalations" },
  { key: "feedback", label: "Feedback" },
  { key: "inquiries", label: "Enquiries" },
  { key: "cases", label: "Cases" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const GATED: CaseStatus[] = ["approved_for_quote_post", "quote_post_published"];

export default function TriagePage(props: PageProps<"/admin/triage">) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Triage</h1>
        <p className="text-sm text-slate-600">Status and assignment for incoming escalations, feedback, enquiries and cases. Contact details are staff-only. Never paste them into rebuttals or n8n.</p>
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <TriageBody searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function TriageBody({ searchParams }: { searchParams: PageProps<"/admin/triage">["searchParams"] }) {
  const ctx = await requireStaffPage("/admin/triage");
  const sp = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === one(sp.tab)) ? (one(sp.tab) as Tab) : "escalations";
  const showClosed = one(sp.closed) === "1";
  const mine = one(sp.mine) === "1";
  const staff: StaffOption[] = await listStaff();

  const link = (patch: Record<string, string>) => {
    const u = new URLSearchParams({ tab, ...(showClosed ? { closed: "1" } : {}), ...(mine ? { mine: "1" } : {}), ...patch });
    for (const [k, v] of [...u.entries()]) if (v === "0") u.delete(k);
    return `/admin/triage?${u}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <Link key={t.key} href={link({ tab: t.key })} aria-current={tab === t.key ? "page" : undefined} className={cx("rounded-full px-4 py-1.5 text-sm font-semibold ring-1", tab === t.key ? "bg-brand-900 text-white ring-brand-900" : "bg-white ring-slate-300 hover:bg-slate-50")}>
            {t.label}
          </Link>
        ))}
        <span className="mx-2 h-5 w-px bg-slate-300" />
        <Link href={link({ closed: showClosed ? "0" : "1" })} className="text-sm font-semibold text-brand-700 hover:underline">{showClosed ? "Hide closed" : "Show closed"}</Link>
        <Link href={link({ mine: mine ? "0" : "1" })} className="text-sm font-semibold text-brand-700 hover:underline">{mine ? "All assignees" : "Assigned to me"}</Link>
      </div>
      {tab === "escalations" && <Escalations showClosed={showClosed} mine={mine ? ctx.user.id : null} staff={staff} />}
      {tab === "feedback" && <Feedback showClosed={showClosed} mine={mine ? ctx.user.id : null} staff={staff} />}
      {tab === "inquiries" && <Inquiries showClosed={showClosed} mine={mine ? ctx.user.id : null} staff={staff} />}
      {tab === "cases" && <Cases showClosed={showClosed} mine={mine ? ctx.user.id : null} staff={staff} />}
    </div>
  );
}

type ListProps = { showClosed: boolean; mine: string | null; staff: StaffOption[] };

function Empty() {
  return <p className="rounded-xl bg-white p-10 text-center text-sm text-slate-500 ring-1 ring-slate-200">Nothing to triage here.</p>;
}

async function caseRefs(ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!unique.length) return new Map<string, string>();
  const { data } = await (await createClient()).from("cases").select("id, case_ref").in("id", unique);
  return new Map((data ?? []).map((c) => [c.id, c.case_ref]));
}

async function Escalations({ showClosed, mine, staff }: ListProps) {
  const supabase = await createClient();
  let q = supabase.from("escalations").select("*").order("created_at", { ascending: false }).limit(100);
  if (!showClosed) q = q.in("status", ["open", "triaging", "in_progress"]);
  if (mine) q = q.eq("assigned_to", mine);
  const { data } = await q;
  const rows = (data ?? []).sort((a, b) => ["critical", "high", "medium", "low"].indexOf(a.priority) - ["critical", "high", "medium", "low"].indexOf(b.priority));
  const refs = await caseRefs(rows.map((r) => r.case_id));
  if (!rows.length) return <Empty />;
  return (
    <ul className="space-y-3">
      {rows.map((e) => (
        <li key={e.id} className="grid gap-4 rounded-xl bg-white p-4 ring-1 ring-slate-200 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <UrgencyBadge urgency={e.priority} />
              {e.case_id && <Link href={`/review/${e.case_id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline">{refs.get(e.case_id) ?? "case"}</Link>}
              <span className="text-xs text-slate-500">{[e.city, e.location_region].filter(Boolean).join(", ")}</span>
              <span className="ml-auto text-xs text-slate-500">{formatDateTime(e.created_at)}</span>
            </div>
            <p>{e.harm_rationale}</p>
            {e.observed_spread && <p className="text-xs text-slate-600">Spread: {e.observed_spread}</p>}
            {e.x_url && <a href={e.x_url} target="_blank" rel="noopener noreferrer" className="block truncate text-xs text-brand-700 hover:underline">{e.x_url}</a>}
            {e.narrative_reference && <p className="text-xs text-slate-600">Ref: {e.narrative_reference}</p>}
            {(e.contact_name || e.contact_email || e.contact_phone || e.contact_handle) && (
              <p className="text-xs text-slate-500">Contact (PII): {[e.contact_name, e.contact_email, e.contact_phone, e.contact_handle && `@${e.contact_handle}`].filter(Boolean).join(" · ")}</p>
            )}
          </div>
          <EscalationTriageForm id={e.id} status={e.status} assignedTo={e.assigned_to} notes={e.resolution_notes} staff={staff} />
        </li>
      ))}
    </ul>
  );
}

async function Feedback({ showClosed, mine, staff }: ListProps) {
  const supabase = await createClient();
  let q = supabase.from("public_feedback").select("*").order("created_at", { ascending: false }).limit(100);
  if (!showClosed) q = q.in("status", ["new", "in_review", "responded"]);
  if (mine) q = q.eq("assigned_to", mine);
  const { data } = await q;
  const rows = data ?? [];
  const refs = await caseRefs(rows.map((r) => r.case_id));
  if (!rows.length) return <Empty />;
  return (
    <ul className="space-y-3">
      {rows.map((f) => (
        <li key={f.id} className="grid gap-4 rounded-xl bg-white p-4 ring-1 ring-slate-200 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold">{FEEDBACK_CATEGORY_LABELS[f.category]}</span>
              {f.rating && <span className="text-xs">{"★".repeat(f.rating)}{"☆".repeat(5 - f.rating)}</span>}
              {f.case_id && <Link href={`/review/${f.case_id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline">{refs.get(f.case_id) ?? "case"}</Link>}
              <span className="ml-auto text-xs text-slate-500">{formatDateTime(f.created_at)}</span>
            </div>
            <p className="whitespace-pre-line">{f.message}</p>
            {f.contact_email && <p className="text-xs text-slate-500">Contact (PII): {f.contact_email}</p>}
          </div>
          <FeedbackTriageForm id={f.id} kind="feedback" status={f.status} assignedTo={f.assigned_to} response={f.staff_response} staff={staff} />
        </li>
      ))}
    </ul>
  );
}

async function Inquiries({ showClosed, mine, staff }: ListProps) {
  const supabase = await createClient();
  let q = supabase.from("inquiries").select("*").order("created_at", { ascending: false }).limit(100);
  if (!showClosed) q = q.in("status", ["new", "in_review", "responded"]);
  if (mine) q = q.eq("assigned_to", mine);
  const { data } = await q;
  const rows = data ?? [];
  if (!rows.length) return <Empty />;
  return (
    <ul className="space-y-3">
      {rows.map((i) => (
        <li key={i.id} className="grid gap-4 rounded-xl bg-white p-4 ring-1 ring-slate-200 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold">{INQUIRY_CATEGORY_LABELS[i.category]}</span>
              <span className="font-semibold">{i.subject}</span>
              <span className="ml-auto text-xs text-slate-500">{formatDateTime(i.created_at)}</span>
            </div>
            <p className="whitespace-pre-line">{i.message}</p>
            <p className="text-xs text-slate-500">From (PII): {i.contact_name} · {i.contact_email}{i.organization ? ` · ${i.organization}` : ""}</p>
          </div>
          <FeedbackTriageForm id={i.id} kind="inquiry" status={i.status} assignedTo={i.assigned_to} response={i.staff_response} staff={staff} />
        </li>
      ))}
    </ul>
  );
}

async function Cases({ showClosed, mine, staff }: ListProps) {
  const supabase = await createClient();
  let q = supabase
    .from("cases")
    .select("id, case_ref, status, category, urgency, claim_summary, assigned_to, public_visible, created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (!showClosed) q = q.not("status", "in", "(quote_post_published,rejected_no_rebuttal)");
  if (mine) q = q.eq("assigned_to", mine);
  const { data } = await q;
  const rows = data ?? [];
  if (!rows.length) return <Empty />;
  return (
    <ul className="space-y-3">
      {rows.map((c) => (
        <li key={c.id} className="space-y-2 rounded-xl bg-white p-4 ring-1 ring-slate-200">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Link href={`/review/${c.id}`} className="font-mono font-semibold text-brand-700 hover:underline">{c.case_ref}</Link>
            <CaseStatusBadge status={c.status} />
            <span className="line-clamp-1 flex-1 text-slate-600">{c.claim_summary}</span>
            <span className="text-xs text-slate-500">{formatDateTime(c.created_at)}</span>
          </div>
          <CaseTriageForm
            id={c.id}
            status={c.status}
            allowed={CASE_STATUS_TRANSITIONS[c.status].filter((s) => !GATED.includes(s))}
            assignedTo={c.assigned_to}
            category={c.category}
            urgency={c.urgency}
            publicVisible={c.public_visible}
            staff={staff}
          />
          {(c.status === "new_triggered" || c.status === "approved_for_quote_post") && <ResendForm id={c.id} status={c.status} />}
        </li>
      ))}
    </ul>
  );
}
