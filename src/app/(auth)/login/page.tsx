import type { Metadata } from "next";
import { Suspense } from "react";

import { RebuttalXLogo } from "@/components/rebuttalx-logo";
import { Card, Container, Skeleton } from "@/components/ui";

import { LoginForm } from "../auth-forms";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <Container className="flex justify-center py-16">
      <Card className="w-full max-w-md">
        <RebuttalXLogo size="sm" className="mb-6" />
        <h1 className="text-2xl font-bold tracking-tight">Sign in</h1>
        <p className="mt-1 mb-6 text-sm text-slate-600">
          You need an account to trigger rebuttals, escalate narratives and send feedback.
        </p>
        <Suspense fallback={<Skeleton className="h-64" />}>
          <LoginForm />
        </Suspense>
      </Card>
    </Container>
  );
}
