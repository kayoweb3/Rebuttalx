import type { Json } from "@/types/database";

/** Compact, collapsible JSON viewer for pipeline output (OCR clues, flags, citations). */
export function JsonBlock({ label, value }: { label: string; value: Json | null | undefined }) {
  const empty =
    value === null ||
    value === undefined ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0);
  if (empty) return null;
  return (
    <details className="rounded-lg bg-slate-50 ring-1 ring-slate-200">
      <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-slate-700">{label}</summary>
      <pre className="max-h-64 overflow-auto px-3 pb-3 font-mono text-xs whitespace-pre-wrap text-slate-700">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}
