import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { Alert, Card, Container, PageHeader, Skeleton } from "@/components/ui";
import { getAuthContext } from "@/lib/auth";

import { EscalationForm } from "./escalation-form";

export const metadata: Metadata = { title: "Priority escalation" };

export default function EscalatePage() {
  return (
    <Container className="py-12">
      <PageHeader eyebrow="Priority request" title="Escalate an urgent narrative">
        For false narratives that risk violence, unrest or mass harm and need attention now.
      </PageHeader>
      <div className="max-w-3xl space-y-6">
        <Alert tone="warning" title="In immediate danger?">
          Contact local emergency services first. RebuttalX counters misinformation; it is not an emergency service.
        </Alert>
        <Card className="p-6 sm:p-8">
          <Suspense fallback={<Skeleton className="h-[36rem]" />}>
            <EscalateGate />
          </Suspense>
        </Card>
      </div>
    </Container>
  );
}

async function EscalateGate() {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login?next=/escalate");
  return <EscalationForm userId={ctx.user.id} defaultName={ctx.profile.display_name ?? ""} />;
}
