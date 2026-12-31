import Link from "next/link";
import { Suspense } from "react";

import { Card, Skeleton } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";

import { FactForm } from "../fact-form";

export const metadata = { title: "New fact" };

export default function NewFactPage() {
  return (
    <div className="space-y-4">
      <Link href="/admin/fact-bank" className="text-sm font-semibold text-brand-700 hover:underline">← Fact Bank</Link>
      <h1 className="text-2xl font-bold">New verified fact</h1>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Gate />
      </Suspense>
    </div>
  );
}

async function Gate() {
  await requireStaffPage("/admin/fact-bank/new");
  return (
    <Card className="p-6">
      <FactForm
        initial={{ id: null, title: "", topic: "", category: "public-safety-unrest", verified_statement: "", primary_sources: [], effective_date: "", status: "needs_review", tags: "", source_case_ref: "", region: "", country_code: "", language_code: "", location_label: "" }}
      />
      <p className="mt-4 text-xs text-slate-500">Save the fact first, then attach linked media on its page.</p>
    </Card>
  );
}
