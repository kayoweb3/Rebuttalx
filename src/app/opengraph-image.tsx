import { ImageResponse } from "next/og";

/**
 * Branded share card for RebuttalX (X, WhatsApp, Telegram, LinkedIn…).
 * Self-contained: no network font fetches. It uses next/og's bundled default
 * font, with a fine text stroke for wordmark weight, and SVG for the emblem, so
 * the build never depends on a font CDN. Statically generated at build time.
 */

export const alt = "RebuttalX: Countering false narratives across Africa with verified proof.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const C = {
  obsidian: "#0B0F17",
  line: "#1E293B",
  cobalt: "#1D4ED8",
  cobaltSoft: "#93C5FD",
  emerald: "#059669",
  ochre: "#C27803",
  white: "#FFFFFF",
  muted: "#94A3B8",
};

/** The X-mark: cobalt rebuttal crossing an emerald (verified) stroke, with a knockout gap. */
function Mark({ px, gap }: { px: number; gap: string }) {
  return (
    <svg width={px} height={px} viewBox="0 0 24 24" fill="none" strokeLinecap="round">
      <path d="M5.5 5.5 18.5 18.5" stroke={C.cobalt} strokeWidth="4.2" />
      <path d="M18.5 5.5 5.5 18.5" stroke={gap} strokeWidth="7" />
      <path d="M18.5 5.5 5.5 18.5" stroke={C.emerald} strokeWidth="4.2" />
    </svg>
  );
}

/** Site host for the footer, only when a real public URL is configured. */
function host(): string | null {
  try {
    const h = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "").host;
    return h && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h) ? h : null;
  } catch {
    return null;
  }
}

export default function OpengraphImage() {
  const site = host();
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          backgroundColor: C.obsidian,
          backgroundImage: `radial-gradient(circle at 88% 8%, rgba(29,78,216,0.38), rgba(11,15,23,0) 48%), radial-gradient(circle at 0% 100%, rgba(5,150,105,0.16), rgba(11,15,23,0) 42%)`,
          color: C.white,
        }}
      >
        {/* Header: emblem + wordmark, ochre tag */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 76,
                height: 76,
                borderRadius: 18,
                backgroundColor: "#111827",
                border: `2px solid ${C.line}`,
                marginRight: 22,
              }}
            >
              <Mark px={50} gap="#111827" />
            </div>
            <div style={{ display: "flex", alignItems: "center", fontSize: 60, letterSpacing: -2, WebkitTextStroke: `1.6px ${C.white}` }}>
              Rebuttal
              <div style={{ display: "flex", marginLeft: -6, marginTop: 6 }}>
                <Mark px={50} gap={C.obsidian} />
              </div>
            </div>
          </div>
          <div
            style={{
              display: "flex",
              padding: "8px 18px",
              borderRadius: 999,
              border: `1.5px solid ${C.ochre}`,
              color: "#E0A12A",
              fontSize: 20,
              letterSpacing: 3,
              textTransform: "uppercase",
            }}
          >
            Pan-African · Human-approved
          </div>
        </div>

        {/* Tagline with an ochre hairline */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", width: 96, height: 3, backgroundColor: C.ochre, marginBottom: 28, borderRadius: 2 }} />
          <div style={{ display: "flex", fontSize: 64, lineHeight: 1.1, letterSpacing: -1.5, maxWidth: 1000, WebkitTextStroke: `0.8px ${C.white}` }}>
            Countering false narratives across Africa with verified proof.
          </div>
        </div>

        {/* Three-step micro-line + footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: `1.5px solid ${C.line}`, paddingTop: 28 }}>
          <div style={{ display: "flex", alignItems: "center", fontSize: 30 }}>
            {["Submit proof.", "Verify facts.", "Rebut on X."].map((step, i) => (
              <div key={step} style={{ display: "flex", alignItems: "center", marginRight: 34 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 40,
                    height: 40,
                    borderRadius: 999,
                    marginRight: 12,
                    fontSize: 22,
                    backgroundColor: i === 2 ? C.emerald : C.cobalt,
                    color: C.white,
                  }}
                >
                  {i + 1}
                </div>
                <div style={{ display: "flex", color: i === 2 ? "#6EE7B7" : C.white }}>{step}</div>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", fontSize: 22, color: site ? C.cobaltSoft : C.muted }}>{site ?? "Evidence first"}</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
