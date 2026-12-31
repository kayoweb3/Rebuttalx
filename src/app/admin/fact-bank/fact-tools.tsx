"use client";

import { useActionState, useState, useTransition } from "react";

import { ActionFeedback } from "@/components/action-feedback";
import { SubmitButton } from "@/components/submit-button";
import { Button, Input, Select } from "@/components/ui";
import { initialAdminState, type AdminActionState } from "@/lib/admin/schemas";
import { FACT_ASSET_ACCEPT, UploadError, uploadFactAssetFile } from "@/lib/media/client-upload";

import { archiveFact, registerFactAsset, removeFactAsset, supersedeFact } from "./actions";

export type FactAssetView = { id: string; url: string | null; name: string; mime: string; size: number; sha256: string | null };

export function FactAssets({ factId, assets }: { factId: string; assets: FactAssetView[] }) {
  const [state, setState] = useState<AdminActionState>(initialAdminState);
  const [alt, setAlt] = useState("");
  const [pending, start] = useTransition();

  function upload(file: File) {
    setState(initialAdminState);
    start(async () => {
      try {
        const up = await uploadFactAssetFile(file, factId);
        setState(await registerFactAsset({ fact_id: factId, alt_text: alt, ...up }));
        setAlt("");
      } catch (err) {
        setState({ status: "error", message: err instanceof UploadError ? err.message : "Upload failed." });
      }
    });
  }

  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {assets.map((a) => (
          <li key={a.id} className="flex items-center gap-3 rounded-lg p-2 text-sm ring-1 ring-slate-200">
            {a.url && a.mime.startsWith("image/") ? (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
              <img src={a.url} alt="" className="size-12 rounded object-cover" />
            ) : (
              <span className="grid size-12 place-items-center rounded bg-slate-100 text-xs uppercase">{a.mime.split("/")[1]}</span>
            )}
            <div className="min-w-0 flex-1">
              {a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer" className="block truncate font-medium text-brand-700 hover:underline">{a.name}</a> : <span className="block truncate">{a.name}</span>}
              <span className="block truncate font-mono text-xs text-slate-500" title={a.sha256 ?? ""}>{(a.size / 1048576).toFixed(2)} MB · sha256 {a.sha256?.slice(0, 16) ?? "—"}…</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => window.confirm(`Remove ${a.name}?`) && start(async () => setState(await removeFactAsset(a.id)))}
            >
              Remove
            </Button>
          </li>
        ))}
        {assets.length === 0 && <li className="text-sm text-slate-500">No linked media.</li>}
      </ul>
      <div className="space-y-2 rounded-lg bg-slate-50 p-3">
        <Input placeholder="Alt text / description (optional)" value={alt} onChange={(e) => setAlt(e.target.value)} aria-label="Alt text" />
        <input
          type="file"
          accept={FACT_ASSET_ACCEPT}
          disabled={pending}
          aria-label="Upload linked media"
          className="block text-sm"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) upload(f);
          }}
        />
        <p className="text-xs text-slate-500">{pending ? "Working…" : "PNG, JPEG, WebP, MP4, WebM, PDF or TXT. Stored privately in fact-bank-assets."}</p>
      </div>
      <ActionFeedback state={state} />
    </div>
  );
}

export function FactLifecycle({ factId, status, candidates }: { factId: string; status: string; candidates: { id: string; label: string }[] }) {
  const [state, action] = useActionState(supersedeFact, initialAdminState);
  const [archState, setArchState] = useState<AdminActionState>(initialAdminState);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-5">
      {status !== "archived" && (
        <div className="space-y-2">
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => window.confirm("Archive this fact? The pipeline will stop citing it.") && start(async () => setArchState(await archiveFact(factId)))}
          >
            Archive fact
          </Button>
          <ActionFeedback state={archState} />
        </div>
      )}
      {status !== "superseded" && (
        <form action={action} className="space-y-2">
          <input type="hidden" name="id" value={factId} />
          <label htmlFor="replacement_id" className="text-sm font-medium">Supersede with a newer verified fact</label>
          <Select id="replacement_id" name="replacement_id" defaultValue="">
            <option value="">Choose replacement…</option>
            {candidates.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </Select>
          <SubmitButton variant="secondary" pendingText="Saving…">Mark superseded</SubmitButton>
          <ActionFeedback state={state.fieldErrors?.replacement_id ? { status: "error", message: state.fieldErrors.replacement_id[0] } : state} />
        </form>
      )}
    </div>
  );
}
