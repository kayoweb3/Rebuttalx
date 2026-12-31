import type { Metadata } from "next";
import Link from "next/link";

import { Card, Container, PageHeader } from "@/components/ui";

import { PricingTable } from "./pricing-table";

export const metadata: Metadata = { title: "Pricing" };

export default function PricingPage() {
  return (
    <Container className="py-12">
      <PageHeader eyebrow="Plans" title="Pricing">
        Reading the <Link className="font-semibold text-brand-700 hover:underline" href="/tracker">tracker</Link> and
        every verified rebuttal is free and needs no account. Plans only cover how many rebuttals you can trigger.
      </PageHeader>
      <PricingTable />
      <div className="mt-10 grid gap-4 md:grid-cols-3">
        <Card className="p-5 text-sm text-slate-600">
          <h2 className="font-semibold text-ink">Every rebuttal is reviewed</h2>
          <p className="mt-1">Paying never skips verification. Every trigger, on every plan, is fact-checked and approved by a human before anything is posted.</p>
        </Card>
        <Card className="p-5 text-sm text-slate-600">
          <h2 className="font-semibold text-ink">Safety reports on every plan</h2>
          <p className="mt-1">All plans include priority escalations for unrest risks. If anyone is in immediate danger, contact local emergency services first.</p>
        </Card>
        <Card className="p-5 text-sm text-slate-600">
          <h2 className="font-semibold text-ink">Newsrooms and NGOs</h2>
          <p className="mt-1">
            Complimentary or discounted access is available for verified newsrooms and civic organisations.{" "}
            <Link className="font-semibold text-brand-700 hover:underline" href="/contact">Contact us</Link>.
          </p>
        </Card>
      </div>
      <p className="mt-6 text-xs text-slate-500">
        Prices in US dollars; local taxes are added at checkout. Lemon Squeezy is the merchant of record and processes payments, so your card details never reach RebuttalX. Limits reset on the 1st of each month (UTC).
      </p>
    </Container>
  );
}
