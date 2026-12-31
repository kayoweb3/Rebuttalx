/**
 * Original, code-drawn visuals (no third-party image files). They show the shape
 * of a rebuttal with neutral placeholder bars instead of real posts or people.
 */

/** A false post, then the sourced quote-post rebuttal that answers it. */
export function QuotePostDiagram({ className = "" }: { className?: string }) {
  return (
    <div
      role="img"
      aria-label="Diagram: a false post is answered by a quote-post rebuttal that cites an official source and is approved by a human reviewer."
      className={`rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200 ${className}`}
    >
      <div aria-hidden="true" className="space-y-3">
        <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
          <div className="flex items-center gap-2">
            <span className="size-6 rounded-full bg-slate-200" />
            <span className="h-2 w-20 rounded bg-slate-200" />
            <span className="ml-auto rounded-full bg-danger/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-danger-ink">False claim</span>
          </div>
          <div className="mt-3 space-y-1.5">
            <span className="block h-2 w-full rounded bg-slate-200" />
            <span className="block h-2 w-3/4 rounded bg-slate-200" />
          </div>
        </div>
        <div className="flex justify-center text-slate-400">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 4v16m0 0-6-6m6 6 6-6" />
          </svg>
        </div>
        <div className="rounded-xl bg-white p-3 shadow-sm ring-2 ring-brand-600">
          <div className="flex items-center gap-2">
            <span className="grid size-6 place-items-center rounded-full bg-brand-600 text-[10px] font-bold text-white">TG</span>
            <span className="h-2 w-24 rounded bg-slate-300" />
            <span className="ml-auto rounded-full bg-verified/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-verified-ink">Rebuttal</span>
          </div>
          <div className="mt-3 space-y-1.5">
            <span className="block h-2 w-full rounded bg-slate-300" />
            <span className="block h-2 w-5/6 rounded bg-slate-300" />
          </div>
          <div className="mt-3 rounded-lg p-2 ring-1 ring-slate-200">
            <span className="block h-2 w-2/3 rounded bg-slate-200" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold">
            <span className="rounded-full bg-brand-50 px-2 py-0.5 text-brand-700">Source: official record</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">✓ Human approved</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Small empty-archive mark: a document with a check. Decorative. */
export function EmptyArchiveIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={className} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <rect x="14" y="8" width="36" height="48" rx="5" className="fill-slate-50 stroke-slate-300" strokeWidth="2.5" />
      <path d="M22 20h20M22 28h20M22 36h12" className="stroke-slate-300" strokeWidth="2.5" />
      <circle cx="44" cy="46" r="10" className="fill-brand-600" />
      <path d="m39.5 46 3 3 6-6" stroke="white" strokeWidth="2.5" />
    </svg>
  );
}
