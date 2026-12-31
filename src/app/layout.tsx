import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";

import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SITE } from "@/lib/constants/site";

import "./globals.css";

// UI: Plus Jakarta Sans (latin-ext covers French, Portuguese, Hausa/Yoruba diacritics).
const sans = Plus_Jakarta_Sans({ variable: "--font-jakarta", subsets: ["latin", "latin-ext"], display: "swap" });
// IDs, X post IDs, hashes and timestamps.
const mono = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"], display: "swap" });

const TITLE = `${SITE.name}: Evidence-first rebuttals for false narratives across Africa`;

/**
 * Absolute base for metadata URLs (og:image, twitter:image, canonical).
 * NEXT_PUBLIC_SITE_URL first; on Vercel previews fall back to the deployment
 * URL; locally to http://localhost:3000. A malformed value never fails the build.
 */
function metadataBase(): URL {
  const candidates = [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`,
    process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`,
  ];
  for (const c of candidates) {
    if (!c) continue;
    try {
      return new URL(c);
    } catch {
      // try the next candidate
    }
  }
  return new URL("http://localhost:3000");
}

export const metadata: Metadata = {
  metadataBase: metadataBase(),
  applicationName: SITE.name,
  title: { default: TITLE, template: `%s · ${SITE.name}` },
  description: SITE.description,
  keywords: ["fact-checking", "misinformation", "Africa", "X", "rebuttal", "verified facts", "public safety"],
  openGraph: {
    type: "website",
    siteName: SITE.name,
    title: TITLE,
    description: SITE.description,
    url: "/",
    locale: "en",
  },
  twitter: { card: "summary_large_image", title: TITLE, description: SITE.description, site: `@${SITE.xHandle}` },
};

export const viewport: Viewport = { themeColor: "#0B0F17" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
          Skip to content
        </a>
        <SiteHeader />
        <main id="main" className="flex-1">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  );
}
