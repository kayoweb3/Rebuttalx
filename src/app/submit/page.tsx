import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { Alert, ButtonLink, Card, Container, PageHeader, Skeleton } from "@/components/ui";
import { getAuthContext } from "@/lib/auth";
import { getUserEntitlements, limitFor } from "@/lib/billing/entitlements";
import { requestNow } from "@/lib/time";

import { TriggerFormContainer } from "./trigger-form";

export const metadata: Metadata = { title: "Trigger a rebuttal" };

export default function SubmitPage() {
  return (
    <Container className="py-12">
      <PageHeader eyebrow="Media + counterproof trigger" title="Trigger a rebuttal">
        Upload proof of the false X post, tell us the fact that disproves it, and we take it from there. Every
        rebuttal is fact-checked and approved by a human before it is posted.
      </PageHeader>
      <div className="grid gap-8 lg:grid-cols-[1fr_18rem]">
        <Card className="p-6 sm:p-8">
          <Suspense fallback={<Skeleton className="h-[40rem]" />}>
            <SubmitGate />
          </Suspense>
        </Card>
        <aside className="space-y-4 text-sm text-slate-600">
          <Card className="p-5">
            <h2 className="font-semibold text-ink">What makes a strong trigger</h2>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li>A clear capture showing the handle, text and date.</li>
              <li>A counterproof from a primary source (official record, original footage, published data).</li>
              <li>The post link, if you have it. It saves time and cost.</li>
            </ul>
          </Card>
          <Card className="p-5">
            <h2 className="font-semibold text-ink">Privacy</h2>
            <p className="mt-2">
              Files go straight to encrypted private storage. They are only shown publicly if the case is verified and
              published. Don&apos;t upload private messages or personal data of private individuals.
            </p>
          </Card>
        </aside>
      </div>
    </Container>
  );
}

async function SubmitGate() {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login?next=/submit");

  // UX hint only: the trigger route re-checks the quota atomically on the server.
  const ent = await getUserEntitlements(ctx.user.id, await requestNow());
  const subLimit = limitFor(ent, "submissions");
  const videoLimit = limitFor(ent, "video_uploads");
  const subsLeft = subLimit === null ? null : Math.max(0, subLimit - ent.usage.submissions);
  const videosLeft = videoLimit === null ? null : Math.max(0, videoLimit - ent.usage.video_uploads);

  if (subsLeft === 0) {
    return (
      <Alert tone="warning" title="Monthly trigger limit reached">
        <p>
          You&apos;ve used all {subLimit} rebuttal triggers included in the {ent.plan.name} plan this month. Your allowance
          resets on the 1st (UTC). Browsing the tracker and verified rebuttals is always free.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <ButtonLink href="/pricing" size="sm" variant="signal">See plans</ButtonLink>
          <ButtonLink href="/tracker" size="sm" variant="secondary">Open the tracker</ButtonLink>
        </div>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {subsLeft !== null && (
        <p className="rounded-lg bg-slate-50 px-4 py-2 text-sm text-slate-600 ring-1 ring-slate-200">
          {ent.plan.name} plan: <strong>{subsLeft}</strong> of {subLimit} triggers left this month
          {videosLeft === 0 ? " · video uploads not included" : videosLeft !== null ? ` · ${videosLeft} video uploads left` : ""}.{" "}
          <a className="font-semibold text-brand-700 hover:underline" href="/pricing">Upgrade</a>
        </p>
      )}
      <TriggerFormContainer userId={ctx.user.id} notifyOptIn={ctx.profile.notify_opt_in} videosRemaining={videosLeft} />
    </div>
  );
}
