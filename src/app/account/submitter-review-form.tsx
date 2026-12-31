"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button, Textarea } from "@/components/ui";
import type { SubmitterReviewResponse } from "@/lib/cases/submitter-review";

export function SubmitterReviewForm({ caseId, caseRef, current }: { caseId: string; caseRef: string; current: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "confirmed" | "changes_requested">(null);
  const [result, setResult] = useState<SubmitterReviewResponse | null>(null);

  async function send(decision: "confirmed" | "changes_requested") {
    setBusy(decision);
    setResult(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/submitter-review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, note: note.trim() || undefined }),
      });
      const body = ((await res.json().catch(() => null)) ?? { ok: false, error: "Unexpected response." }) as SubmitterReviewResponse;
      setResult(body);
      if (body.ok) {
        setNote("");
        router.refresh();
      }
    } catch {
      setResult({ ok: false, error: "Network error. Please try again." });
    }
    setBusy(null);
  }

  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium" htmlFor={`note-${caseId}`}>
        Note for the reviewer <span className="font-normal text-slate-500">(required when requesting changes)</span>
      </label>
      <Textarea
        id={`note-${caseId}`}
        rows={3}
        maxLength={2000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="e.g. The post is from 12 Dec, not today. The official source is …"
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => send("confirmed")} disabled={busy !== null}>
          {busy === "confirmed" ? "Saving…" : current === "confirmed" ? "Confirm again" : "Confirm details"}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => send("changes_requested")} disabled={busy !== null}>
          {busy === "changes_requested" ? "Sending…" : "Request changes"}
        </Button>
        <a className="self-center text-sm font-semibold text-brand-700 hover:underline" href={`/feedback?case=${encodeURIComponent(caseRef)}&type=additional_evidence`}>
          Add evidence files
        </a>
      </div>
      {result && <Alert tone={result.ok ? "success" : "error"}>{result.ok ? result.message : result.error}</Alert>}
    </div>
  );
}
