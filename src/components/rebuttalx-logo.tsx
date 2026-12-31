import { cx } from "./ui";

/**
 * RebuttalX X-mark: two crossing strokes, the rebuttal (cobalt) answering the
 * claim it crosses out (emerald = verified). Decorative unless `label` is given.
 */
export function RebuttalXMark({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cx("shrink-0", className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      fill="none"
      strokeLinecap="round"
    >
      <path d="M5.5 5.5 18.5 18.5" stroke="#1D4ED8" strokeWidth="4.2" />
      {/* Knockout gap so the strokes read as two distinct marks on any surface. */}
      <path d="M18.5 5.5 5.5 18.5" stroke="var(--rx-gap, #ffffff)" strokeWidth="7" />
      <path d="M18.5 5.5 5.5 18.5" stroke="#059669" strokeWidth="4.2" />
    </svg>
  );
}

/**
 * Wordmark: "Rebuttal" in tight bold sans + the X-mark. `tone="dark"` for
 * night surfaces. Text stays real text (selectable, translatable, accessible).
 */
export function RebuttalXLogo({ tone = "light", size = "md", className }: { tone?: "light" | "dark"; size?: "sm" | "md" | "lg"; className?: string }) {
  const text = { sm: "text-base", md: "text-lg", lg: "text-2xl" }[size];
  const mark = { sm: "size-4", md: "size-5", lg: "size-7" }[size];
  return (
    <span
      className={cx("inline-flex items-center font-extrabold tracking-[-0.03em]", text, tone === "dark" ? "text-white" : "text-ink", className)}
      style={{ ["--rx-gap" as string]: tone === "dark" ? "#0B0F17" : "#FFFFFF" }}
      aria-label="RebuttalX"
      role="img"
    >
      <span aria-hidden="true">Rebuttal</span>
      <RebuttalXMark className={cx(mark, "-ml-px translate-y-px")} />
    </span>
  );
}
