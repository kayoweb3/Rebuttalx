import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { Card, Container, PageHeader, Skeleton } from "@/components/ui";
import { getAuthContext } from "@/lib/auth";
import { FEEDBACK_CATEGORIES } from "@/lib/constants/forms";
import { caseRefSchema } from "@/lib/validation/schemas";
import type { FeedbackCategory } from "@/types/database";

import { FeedbackForm } from "./feedback-form";

export const metadata: Metadata = { title: "Feedback & corrections" };

export default function FeedbackPage(props: PageProps<"/feedback">) {
  return (
    <Container className="py-12">
      <PageHeader eyebrow="Public feedback" title="Corrections, evidence & feedback">
        Spotted an error, have new evidence for a case, or want to tell us how we&apos;re doing? We read everything.
      </PageHeader>
      <Card className="max-w-3xl p-6 sm:p-8">
        <Suspense fallback={<Skeleton className="h-[30rem]" />}>
          <FeedbackGate searchParams={props.searchParams} />
        </Suspense>
      </Card>
    </Container>
  );
}

async function FeedbackGate({ searchParams }: { searchParams: PageProps<"/feedback">["searchParams"] }) {
  const ctx = await getAuthContext();
  const params = await searchParams;
  const rawCase = typeof params.case === "string" ? params.case : "";
  const rawType = typeof params.type === "string" ? params.type : "";

  if (!ctx) {
    const qs = new URLSearchParams({ ...(rawCase && { case: rawCase }), ...(rawType && { type: rawType }) }).toString();
    redirect(`/login?next=${encodeURIComponent(`/feedback${qs ? `?${qs}` : ""}`)}`);
  }

  const caseRef = caseRefSchema.safeParse(rawCase);
  const category = (FEEDBACK_CATEGORIES as readonly string[]).includes(rawType)
    ? (rawType as FeedbackCategory)
    : "correction_request";

  return (
    <FeedbackForm
      userId={ctx.user.id}
      defaultCaseRef={caseRef.success ? caseRef.data : ""}
      defaultCategory={category}
    />
  );
}
