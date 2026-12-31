import type { Metadata } from "next";
import { Suspense } from "react";

import { ButtonLink, Card, Container, PageHeader, Skeleton } from "@/components/ui";
import { getAuthContext } from "@/lib/auth";
import { COVERAGE_SCOPE, OPERATING_HOURS, SITE } from "@/lib/constants/site";

import { ContactForm } from "./contact-form";

export const metadata: Metadata = { title: "Contact & partnerships" };

const AUDIENCES = [
  { title: "Media partners", body: "Syndicate verified rebuttals or co-investigate viral narratives." },
  { title: "Researchers", body: "Access aggregated, anonymised narrative and category trends." },
  { title: "Legal & fact-checking contributors", body: "Help verify primary sources or review sensitive claims." },
] as const;

export default function ContactPage() {
  return (
    <Container className="py-12">
      <PageHeader eyebrow="Contact" title="Contact & partnerships">
        Questions about a case, partnership proposals or contributor applications. We usually reply within two working days.
      </PageHeader>
      <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
        <Card className="p-6 sm:p-8">
          <Suspense fallback={<Skeleton className="h-[32rem]" />}>
            <ContactGate />
          </Suspense>
        </Card>
        <aside className="space-y-4 text-sm text-slate-600">
          {AUDIENCES.map((a) => (
            <Card key={a.title} className="p-5">
              <h2 className="font-semibold text-ink">{a.title}</h2>
              <p className="mt-1">{a.body}</p>
            </Card>
          ))}
          <Card className="p-5">
            <h2 className="font-semibold text-ink">Hours & scope</h2>
            <ul className="mt-2 space-y-1">
              {OPERATING_HOURS.map((h) => (
                <li key={h.label}><span className="text-slate-500">{h.label}:</span> {h.value}</li>
              ))}
            </ul>
            <ul className="mt-3 list-disc space-y-1 pl-4">
              {COVERAGE_SCOPE.map((s) => <li key={s}>{s}</li>)}
            </ul>
            <p className="mt-3">Email: {SITE.contactEmail}</p>
          </Card>
        </aside>
      </div>
    </Container>
  );
}

async function ContactGate() {
  const ctx = await getAuthContext();
  if (!ctx) {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">Sign in to send an enquiry</h2>
        <p className="text-sm text-slate-600">
          To keep our inbox free of spam and let you follow replies, enquiries are sent from a RebuttalX account.
          You can also email us directly at <strong>{SITE.contactEmail}</strong>.
        </p>
        <div className="flex gap-3">
          <ButtonLink href="/login?next=/contact">Sign in</ButtonLink>
          <ButtonLink href="/signup?next=/contact" variant="secondary">Create an account</ButtonLink>
        </div>
      </div>
    );
  }
  return <ContactForm defaultName={ctx.profile.display_name ?? ""} defaultEmail={ctx.user.email ?? ""} />;
}
