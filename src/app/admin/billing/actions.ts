"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import type { AdminActionState } from "@/lib/admin/schemas";
import { writeAuditLog } from "@/lib/audit";
import { authorizeStaff } from "@/lib/auth";
import { effectiveTier } from "@/lib/billing/entitlements";
import { planOverrideSchema } from "@/lib/billing/schemas";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";

/**
 * Admin-only manual plan override (testing, complimentary newsroom/NGO access).
 * Uses the admin's own RLS client (subscriptions_update_admin). Refuses to
 * overwrite a live provider-billed plan, which would orphan the paid subscription.
 */
export async function overridePlan(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const guard = await authorizeStaff("admin");
  if (!guard.ok) return { status: "error", message: guard.status === 401 ? "Session expired." : "Only admins can change plans." };

  const parsed = planOverrideSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", message: "Invalid request.", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { user_id, tier, days, note } = parsed.data;

  const supabase = await createClient();
  const now = await requestNow();
  const { data: sub } = await supabase.from("subscriptions").select("*").eq("profile_id", user_id).maybeSingle();
  if (!sub) return { status: "error", message: "Subscription row not found. Has migration 004 been applied?" };

  const liveBilled = sub.provider !== "manual" && effectiveTier(sub, now) !== "free" && sub.status !== "canceled" && !sub.cancel_at_period_end;
  if (liveBilled) {
    return { status: "error", message: `This user pays through ${sub.provider}. Cancel that subscription first; it would otherwise keep charging.` };
  }

  const end = days ? new Date(now.getTime() + days * 86_400_000).toISOString() : null;
  const { error } = await supabase
    .from("subscriptions")
    .update({
      tier,
      status: "active",
      provider: "manual",
      billing_interval: null,
      plan_code: null,
      provider_subscription_id: null,
      current_period_start: tier === "free" ? null : now.toISOString(),
      current_period_end: tier === "free" ? null : end,
      cancel_at_period_end: false,
      manual_note: tier === "free" ? null : note,
      granted_by: tier === "free" ? null : guard.ctx.user.id,
    })
    .eq("id", sub.id);
  if (error) return { status: "error", message: error.message };

  await writeAuditLog({
    entity_type: "subscription",
    entity_id: user_id,
    actor_id: guard.ctx.user.id,
    actor_kind: "admin",
    workflow_step: "admin",
    action: "billing.plan_overridden",
    status: "success",
    details: { from: { tier: sub.tier, provider: sub.provider, status: sub.status }, to: { tier, days, note } },
  });
  refresh();
  return { status: "success", message: tier === "free" ? "Reset to Free." : `Granted ${tier}${days ? ` for ${days} days` : " (open-ended)"}.` };
}
