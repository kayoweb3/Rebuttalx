import { Suspense } from "react";

import { StatCard } from "@/components/action-feedback";
import { Alert, Button, Card, Input, Skeleton } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { effectiveTier } from "@/lib/billing/entitlements";
import { formatPrice, PLANS, SUBSCRIPTION_TIER_LABELS } from "@/lib/billing/plans";
import { formatDate, formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";

import { PlanForm } from "./plan-form";

export const metadata = { title: "Billing" };

export default function BillingPage(props: PageProps<"/admin/billing">) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Subscriptions & revenue</h1>
        <p className="text-sm text-slate-600">Admins only. Plan overrides are written to the audit log. Revenue is an estimate from plan prices, not a payout report.</p>
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Billing searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function Billing({ searchParams }: { searchParams: PageProps<"/admin/billing">["searchParams"] }) {
  await requireStaffPage("/admin/billing", "admin");
  const q = one((await searchParams).q).trim().slice(0, 100).replace(/[%,()*]/g, "");
  const supabase = await createClient();
  const now = await requestNow();

  let profilesQuery = supabase.from("profiles").select("id, display_name, x_handle, role").order("created_at", { ascending: false }).limit(100);
  if (q) profilesQuery = profilesQuery.or(`display_name.ilike.%${q}%,x_handle.ilike.%${q}%`);

  const [subsRes, eventsRes, profilesRes] = await Promise.all([
    supabase.from("subscriptions").select("profile_id, tier, status, provider, billing_interval, current_period_end, cancel_at_period_end, manual_note").limit(10000),
    supabase.from("billing_events").select("id, event_type, outcome, details, created_at").order("created_at", { ascending: false }).limit(10),
    profilesQuery,
  ]);
  const subs = subsRes.data ?? [];
  const byProfile = new Map(subs.map((s) => [s.profile_id, s]));

  let pro = 0, org = 0, comp = 0, pastDue = 0, ending = 0, mrr = 0;
  for (const s of subs) {
    const tier = effectiveTier(s, now);
    if (tier === "free") continue;
    if (tier === "pro") pro++;
    else org++;
    if (s.provider === "manual") { comp++; continue; }
    if (s.status === "past_due") pastDue++;
    if (s.cancel_at_period_end || s.status === "canceled") ending++;
    else mrr += s.billing_interval === "annual" ? PLANS[tier].price.annual / 12 : PLANS[tier].price.monthly;
  }

  return (
    <div className="space-y-8">
      {subsRes.error && <Alert tone="error" title="Billing tables unavailable">{subsRes.error.message}. Apply migration 004_subscriptions.sql.</Alert>}
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Pro (active)" value={pro} />
        <StatCard label="Organization (active)" value={org} />
        <StatCard label="Est. recurring / month" value={formatPrice(Math.round(mrr))} hint="Renewing paid plans; annual ÷ 12" />
        <StatCard label="Complimentary" value={comp} hint={`${subs.length - pro - org} on Free`} />
        <StatCard label="Payment failed (past due)" value={pastDue} tone={pastDue > 0 ? "alert" : "default"} />
        <StatCard label="Canceling at period end" value={ending} />
      </section>

      <Card>
        <h2 className="font-semibold">Recent billing events</h2>
        {(eventsRes.data ?? []).length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No webhook events yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {(eventsRes.data ?? []).map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="font-mono">{e.event_type}</span>
                <span className={e.outcome === "applied" ? "text-verified-ink" : "text-slate-500"}>{e.outcome}</span>
                <span className="text-slate-500">{formatDateTime(e.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="space-y-3">
        <h2 className="font-semibold">Plans by user</h2>
        <form action="/admin/billing" method="get" role="search" className="flex gap-2">
          <Input name="q" type="search" defaultValue={q} placeholder="Search display name or X handle" aria-label="Search users" className="max-w-sm" />
          <Button type="submit" variant="secondary">Search</Button>
        </form>
        <div className="overflow-x-auto rounded-xl bg-white ring-1 ring-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr><th className="px-4 py-2">User</th><th className="px-4 py-2">Plan now</th><th className="px-4 py-2">Billing</th><th className="px-4 py-2">Period end</th><th className="px-4 py-2">Override</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(profilesRes.data ?? []).map((p) => {
                const s = byProfile.get(p.id);
                const tier = s ? effectiveTier(s, now) : "free";
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-2">
                      <span className="font-medium">{p.display_name ?? "—"}</span>
                      {p.x_handle && <span className="ml-1 text-xs text-slate-500">@{p.x_handle}</span>}
                      {p.role !== "user" && <span className="ml-1 text-xs font-semibold text-brand-700">({p.role})</span>}
                    </td>
                    <td className="px-4 py-2 font-semibold">{SUBSCRIPTION_TIER_LABELS[tier]}</td>
                    <td className="px-4 py-2 text-slate-600">
                      {s ? `${s.provider}${s.provider !== "manual" ? ` · ${s.status.replace(/_/g, " ")}` : ""}${s.cancel_at_period_end ? " · ending" : ""}` : "—"}
                      {s?.manual_note && <span className="block text-xs text-slate-500">{s.manual_note}</span>}
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap text-slate-500">{s?.current_period_end ? formatDate(s.current_period_end) : "—"}</td>
                    <td className="px-4 py-2"><PlanForm userId={p.id} tier={tier} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
