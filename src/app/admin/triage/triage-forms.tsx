"use client";

import { useActionState } from "react";

import { ActionFeedback } from "@/components/action-feedback";
import { SubmitButton } from "@/components/submit-button";
import { Select, Textarea } from "@/components/ui";
import { initialAdminState } from "@/lib/admin/schemas";
import { NARRATIVE_CATEGORIES } from "@/lib/constants/categories";
import { HARM_LEVELS, HARM_LEVEL_SHORT } from "@/lib/constants/forms";
import { CASE_STATUS_LABELS, ESCALATION_STATUSES, ESCALATION_STATUS_LABELS, FEEDBACK_STATUSES, FEEDBACK_STATUS_LABELS } from "@/lib/constants/statuses";
import type { CaseStatus, EscalationStatus, FeedbackStatus, HarmLevel, NarrativeCategory } from "@/types/database";

import { resendToN8n, updateCaseTriage, updateEscalation, updateFeedbackOrInquiry } from "./actions";

export type StaffOption = { id: string; name: string };

function Assignee({ staff, value }: { staff: StaffOption[]; value: string | null }) {
  return (
    <Select name="assigned_to" defaultValue={value ?? ""} aria-label="Assigned to">
      <option value="">Unassigned</option>
      {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </Select>
  );
}

export function EscalationTriageForm({ id, status, assignedTo, notes, staff }: { id: string; status: EscalationStatus; assignedTo: string | null; notes: string | null; staff: StaffOption[] }) {
  const [state, action] = useActionState(updateEscalation, initialAdminState);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <div className="grid grid-cols-2 gap-2">
        <Select name="status" defaultValue={status} aria-label="Status">
          {ESCALATION_STATUSES.map((s) => <option key={s} value={s}>{ESCALATION_STATUS_LABELS[s]}</option>)}
        </Select>
        <Assignee staff={staff} value={assignedTo} />
      </div>
      <Textarea name="resolution_notes" rows={2} defaultValue={notes ?? ""} placeholder="Resolution notes (internal)" aria-label="Resolution notes" />
      <div className="flex items-center gap-3"><SubmitButton size="sm" pendingText="Saving…">Save</SubmitButton><ActionFeedback state={state} /></div>
    </form>
  );
}

export function FeedbackTriageForm({ id, kind, status, assignedTo, response, staff }: { id: string; kind: "feedback" | "inquiry"; status: FeedbackStatus; assignedTo: string | null; response: string | null; staff: StaffOption[] }) {
  const [state, action] = useActionState(updateFeedbackOrInquiry, initialAdminState);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="kind" value={kind} />
      <div className="grid grid-cols-2 gap-2">
        <Select name="status" defaultValue={status} aria-label="Status">
          {FEEDBACK_STATUSES.map((s) => <option key={s} value={s}>{FEEDBACK_STATUS_LABELS[s]}</option>)}
        </Select>
        <Assignee staff={staff} value={assignedTo} />
      </div>
      <Textarea name="staff_response" rows={2} defaultValue={response ?? ""} placeholder="Staff response / notes" aria-label="Staff response" />
      <div className="flex items-center gap-3"><SubmitButton size="sm" pendingText="Saving…">Save</SubmitButton><ActionFeedback state={state} /></div>
    </form>
  );
}

export function CaseTriageForm({
  id, status, allowed, assignedTo, category, urgency, publicVisible, staff,
}: { id: string; status: CaseStatus; allowed: CaseStatus[]; assignedTo: string | null; category: NarrativeCategory; urgency: HarmLevel; publicVisible: boolean; staff: StaffOption[] }) {
  const [state, action] = useActionState(updateCaseTriage, initialAdminState);
  return (
    <form action={action} className="grid items-center gap-2 md:grid-cols-[1.6fr_1.2fr_1.4fr_0.8fr_auto_auto]">
      <input type="hidden" name="id" value={id} />
      <Select name="status" defaultValue={status} aria-label="Status">
        {[status, ...allowed].map((s) => <option key={s} value={s}>{CASE_STATUS_LABELS[s]}</option>)}
      </Select>
      <Assignee staff={staff} value={assignedTo} />
      <Select name="category" defaultValue={category} aria-label="Category">
        {NARRATIVE_CATEGORIES.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
      </Select>
      <Select name="urgency" defaultValue={urgency} aria-label="Urgency">
        {HARM_LEVELS.map((h) => <option key={h} value={h}>{HARM_LEVEL_SHORT[h]}</option>)}
      </Select>
      <label className="flex items-center gap-1.5 text-xs whitespace-nowrap"><input type="checkbox" name="public_visible" defaultChecked={publicVisible} className="size-4" /> Public</label>
      <div className="flex items-center gap-2"><SubmitButton size="sm" pendingText="…">Save</SubmitButton><ActionFeedback state={state} /></div>
    </form>
  );
}

/** Shown on cases that may be stuck because the first n8n dispatch never landed. */
export function ResendForm({ id, status }: { id: string; status: CaseStatus }) {
  const [state, action] = useActionState(resendToN8n, initialAdminState);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
      <input type="hidden" name="id" value={id} />
      <span>{status === "new_triggered" ? "No analysis yet?" : "Approved but not publishing?"} Check the audit log first, then</span>
      <SubmitButton size="sm" variant="secondary" pendingText="Re-sending…">Re-send to n8n</SubmitButton>
      <ActionFeedback state={state} />
    </form>
  );
}
