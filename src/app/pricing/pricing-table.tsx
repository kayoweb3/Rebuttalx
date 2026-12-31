"use client";

import { useState } from "react";

import { CheckoutButton } from "@/components/billing-buttons";
import { ButtonLink, cx } from "@/components/ui";
import { annualSavingMonths, formatPrice, PLANS, SUBSCRIPTION_TIERS } from "@/lib/billing/plans";
import type { BillingInterval } from "@/types/database";

export function PricingTable() {
  const [interval, setBillingInterval] = useState<BillingInterval>("monthly");

  return (
    <div className="space-y-8">
      <div role="radiogroup" aria-label="Billing period" className="mx-auto flex w-fit rounded-full bg-slate-100 p-1 ring-1 ring-slate-200">
        {(["monthly", "annual"] as const).map((i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={interval === i}
            onClick={() => setBillingInterval(i)}
            className={cx("rounded-full px-4 py-1.5 text-sm font-semibold", interval === i ? "bg-white text-ink shadow-sm" : "text-slate-600 hover:text-ink")}
          >
            {i === "monthly" ? "Monthly" : "Annual (save ~2 months)"}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {SUBSCRIPTION_TIERS.map((tier) => {
          const plan = PLANS[tier];
          const featured = tier === "pro";
          const price = plan.price[interval];
          return (
            <section
              key={tier}
              aria-labelledby={`plan-${tier}`}
              className={cx("flex flex-col rounded-2xl bg-white p-6 shadow-sm ring-1", featured ? "ring-2 ring-brand-600" : "ring-slate-200")}
            >
              <div className="flex items-center justify-between">
                <h2 id={`plan-${tier}`} className="text-xl font-bold">{plan.name}</h2>
                {featured && <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Most popular</span>}
              </div>
              <p className="mt-1 text-sm text-slate-600">{plan.tagline}</p>
              <p className="mt-5">
                <span className="text-3xl font-extrabold">{formatPrice(price)}</span>
                {price > 0 && <span className="text-sm text-slate-500"> / {interval === "monthly" ? "month" : "year"}</span>}
              </p>
              {interval === "annual" && annualSavingMonths(plan) > 0 && (
                <p className="text-xs font-semibold text-verified-ink">{annualSavingMonths(plan)} months free vs monthly</p>
              )}
              <ul className="mt-5 flex-1 space-y-2 text-sm text-slate-700">
                {plan.features.map((f) => (
                  <li key={f} className="flex gap-2"><span aria-hidden="true" className="text-brand-600">✓</span>{f}</li>
                ))}
              </ul>
              <div className="mt-6">
                {tier === "free" ? (
                  <ButtonLink href="/signup" variant="secondary" className="w-full">Create a free account</ButtonLink>
                ) : (
                  <CheckoutButton tier={tier} interval={interval} label={`Choose ${plan.name}`} variant={featured ? "signal" : "primary"} />
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
