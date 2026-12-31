import type { Metadata } from "next";
import { Suspense } from "react";

import { RebuttalXLogo } from "@/components/rebuttalx-logo";
import { Card, Container, Skeleton } from "@/components/ui";

import { SignupForm } from "../auth-forms";

export const metadata: Metadata = { title: "Create an account" };

export default function SignupPage() {
  return (
    <Container className="flex justify-center py-16">
      <Card className="w-full max-w-md">
        <RebuttalXLogo size="sm" className="mb-6" />
        <h1 className="text-2xl font-bold tracking-tight">Create an account</h1>
        <p className="mt-1 mb-6 text-sm text-slate-600">
          Accounts let us send you case updates and keep submissions accountable. We never publish your details.
        </p>
        <Suspense fallback={<Skeleton className="h-80" />}>
          <SignupForm />
        </Suspense>
      </Card>
    </Container>
  );
}
