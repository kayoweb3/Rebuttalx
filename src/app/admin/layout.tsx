import type { Metadata } from "next";
import { Suspense } from "react";

import { Container, Skeleton } from "@/components/ui";

import { AdminNav } from "./admin-nav";

export const metadata: Metadata = { title: { default: "Admin", template: "%s · Admin · RebuttalX" }, robots: { index: false } };

/**
 * Static shell only. Every admin page authorizes itself inside its own
 * <Suspense> boundary (requireStaffPage), so no page renders data for a
 * non-staff user even though layouts and pages render in parallel.
 */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <Container className="py-8">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">Admin & reporting</p>
      <div className="mt-3">
        <Suspense fallback={<Skeleton className="h-10" />}>
          <AdminNav />
        </Suspense>
      </div>
      <div className="mt-6">{children}</div>
    </Container>
  );
}
