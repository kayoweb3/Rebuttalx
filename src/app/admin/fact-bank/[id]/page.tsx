import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Alert, Card, Skeleton } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { FACT_STATUS_LABELS } from "@/lib/constants/statuses";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";

import { FactForm, type PrimarySource } from "../fact-form";
import { FactAssets, FactLifecycle } from "../fact-tools";

export const metadata = { title: "Edit fact" };

export default function FactPage(props: PageProps<"/admin/fact-bank/[id]">) {
  return (
    <div className="space-y-4">
      <Link href="/admin/fact-bank" className="text-sm font-semibold text-brand-700 hover:underline">← Fact Bank</Link>
      <Suspense fallback={<Skeleton className="h-[40rem]" />}>
        <FactEditor params={props.params} />
      </Suspense>
    </div>
  );
}

function sources(v: Json): PrimarySource[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((s) =>
    s && typeof s === "object" && !Array.isArray(s) && typeof s.url === "string"
      ? [{
          url: s.url,
          title: typeof s.title === "string" ? s.title : undefined,
          publisher: typeof s.publisher === "string" ? s.publisher : undefined,
          published_at: typeof s.published_at === "string" ? s.published_at : undefined,
        }]
      : [],
  );
}

async function FactEditor({ params }: { params: PageProps<"/admin/fact-bank/[id]">["params"] }) {
  const { id } = await params;
  await requireStaffPage(`/admin/fact-bank/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const supabase = await createClient();
  const { data: fact } = await supabase.from("fact_bank_items").select("*").eq("id", id).maybeSingle();
  if (!fact) notFound();

  const [{ data: assets }, { data: candidates }, { data: sourceCase }, { data: successor }, { data: citedBy }, { data: history }] = await Promise.all([
    supabase.from("media_assets").select("id, storage_path, original_filename, mime_type, size_bytes, sha256").eq("fact_bank_item_id", id).order("created_at"),
    supabase.from("fact_bank_items").select("id, fact_ref, title").eq("status", "verified").neq("id", id).order("updated_at", { ascending: false }).limit(200),
    fact.source_case_id ? supabase.from("cases").select("case_ref").eq("id", fact.source_case_id).maybeSingle() : Promise.resolve({ data: null }),
    fact.superseded_by ? supabase.from("fact_bank_items").select("id, fact_ref, title").eq("id", fact.superseded_by).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("fact_check_assessments").select("case_id").contains("fact_bank_item_ids", [id]).limit(50),
    supabase.from("audit_workflow_logs").select("id, action, actor_kind, created_at").eq("entity_type", "fact_bank_item").eq("entity_id", id).order("created_at", { ascending: false }).limit(20),
  ]);

  const rows = assets ?? [];
  const { data: signed } = rows.length
    ? await supabase.storage.from("fact-bank-assets").createSignedUrls(rows.map((a) => a.storage_path), 900)
    : { data: [] };
  const urlByPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-2xl font-bold">{fact.fact_ref}</h1>
        <span className="rounded-full bg-slate-100 px-3 py-0.5 text-sm font-semibold">{FACT_STATUS_LABELS[fact.status]}</span>
        <span className="text-xs text-slate-500">
          {fact.verified_at ? `Verified ${formatDateTime(fact.verified_at)} · ` : ""}Updated {formatDateTime(fact.updated_at)}
        </span>
      </header>
      {successor && (
        <Alert tone="warning">
          Superseded by <Link className="font-semibold underline" href={`/admin/fact-bank/${successor.id}`}>{successor.fact_ref}: {successor.title}</Link>.
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card className="p-6">
          <FactForm
            key={fact.updated_at}
            initial={{
              id: fact.id,
              title: fact.title,
              topic: fact.topic ?? "",
              category: fact.category,
              verified_statement: fact.verified_statement,
              primary_sources: sources(fact.primary_sources),
              effective_date: fact.effective_date ?? "",
              status: fact.status,
              tags: fact.tags.join(", "),
              source_case_ref: sourceCase?.case_ref ?? "",
              region: fact.region ?? "",
              country_code: fact.country_code ?? "",
              language_code: fact.language_code ?? "",
              location_label: fact.location_label ?? "",
            }}
          />
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="mb-3 font-bold">Linked media</h2>
            <FactAssets
              factId={fact.id}
              assets={rows.map((a) => ({ id: a.id, url: urlByPath.get(a.storage_path) ?? null, name: a.original_filename ?? a.storage_path.split("/").pop() ?? "file", mime: a.mime_type, size: a.size_bytes, sha256: a.sha256 }))}
            />
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 font-bold">Lifecycle</h2>
            <FactLifecycle factId={fact.id} status={fact.status} candidates={(candidates ?? []).map((c) => ({ id: c.id, label: `${c.fact_ref}: ${c.title}` }))} />
          </Card>
          <Card className="p-5 text-sm">
            <h2 className="mb-2 font-bold">Usage & history</h2>
            <p className="text-slate-600">Cited by {new Set((citedBy ?? []).map((c) => c.case_id)).size} case assessment(s).</p>
            <ul className="mt-3 space-y-1 text-xs">
              {(history ?? []).map((h) => (
                <li key={h.id} className="flex gap-2"><span className="font-mono">{h.action}</span><span className="text-slate-500">{h.actor_kind}</span><span className="ml-auto text-slate-400">{formatDateTime(h.created_at)}</span></li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
