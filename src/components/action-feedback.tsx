import type { AdminActionState } from "@/lib/admin/schemas";

/** Inline status line for admin forms. */
export function ActionFeedback({ state }: { state: AdminActionState }) {
  if (state.status === "idle" || !state.message) return null;
  return (
    <p role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? "text-xs font-medium text-danger-ink" : "text-xs font-medium text-verified-ink"}>
      {state.message}
    </p>
  );
}

export function StatCard({ label, value, hint, tone = "default" }: { label: string; value: string | number; hint?: string; tone?: "default" | "alert" }) {
  return (
    <div className={tone === "alert" ? "rounded-xl bg-danger/5 p-4 ring-1 ring-danger/25" : "rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200"}>
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
