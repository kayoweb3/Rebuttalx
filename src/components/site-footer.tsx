import Link from "next/link";

import { NARRATIVE_CATEGORIES } from "@/lib/constants/categories";
import { OPERATING_HOURS, SITE } from "@/lib/constants/site";

import { RebuttalXLogo } from "./rebuttalx-logo";
import { Container } from "./ui";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line bg-white">
      <Container className="grid gap-8 py-10 text-sm text-slate-600 md:grid-cols-4">
        <div className="md:col-span-1">
          <RebuttalXLogo size="sm" />
          <p className="mt-2">{SITE.tagline}</p>
        </div>
        <div>
          <p className="font-semibold text-ink">Categories</p>
          <ul className="mt-2 space-y-1">
            {NARRATIVE_CATEGORIES.map((c) => (
              <li key={c.slug}>
                <Link className="hover:text-brand-700" href={`/tracker?category=${c.slug}`}>
                  {c.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="font-semibold text-ink">Response hours</p>
          <ul className="mt-2 space-y-1">
            {OPERATING_HOURS.map((h) => (
              <li key={h.label}>
                <span className="text-slate-500">{h.label}:</span> {h.value}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="font-semibold text-ink">Get in touch</p>
          <ul className="mt-2 space-y-1">
            <li><Link className="hover:text-brand-700" href="/contact">Contact & partnerships</Link></li>
            <li><Link className="hover:text-brand-700" href="/feedback">Corrections & feedback</Link></li>
            <li><Link className="hover:text-brand-700" href="/escalate">Priority escalation</Link></li>
            <li>X: @{SITE.xHandle}</li>
          </ul>
        </div>
      </Container>
      <Container className="border-t border-line py-4 text-xs text-slate-500">
        Every rebuttal is checked against primary sources and approved by a human before it is published. We rebut claims, not people. Serving communities across Africa.
      </Container>
    </footer>
  );
}
