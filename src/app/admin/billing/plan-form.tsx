"use client";

import { useActionState } from "react";

import { ActionFeedback } from "@/components/action-feedback";
import { SubmitButton } from "@/components/submit-button";
import { Input, Select } from "@/components/ui";
import { initialAdminState } from "@/lib/admin/schemas";
import { SUBSCRIPTION_TIER_LABELS, SUBSCRIPTION_TIERS } from "@/lib/billing/plans";
import type { SubscriptionTier } from "@/types/database";

import { overridePlan } from "./actions";

export function PlanForm({ userId, tier }: { userId: string; tier: SubscriptionTier }) {
  const [state, action] = useActionState(overridePlan, initialAdminState);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="user_id" value={userId} />
      <Select name="tier" defaultValue={tier} aria-label="Plan" className="w-36">
        {SUBSCRIPTION_TIERS.map((t) => <option key={t} value={t}>{SUBSCRIPTION_TIER_LABELS[t]}</option>)}
      </Select>
      <Input name="days" type="number" min={1} max={730} placeholder="Days" aria-label="Days (empty = open-ended)" className="w-20" />
      <Input name="note" maxLength={500} placeholder="Note (e.g. NGO comp)" aria-label="Note" className="w-44" />
      <SubmitButton size="sm" variant="secondary" pendingText="…">Apply</SubmitButton>
      <ActionFeedback state={state} />
    </form>
  );
}
