import Link from "next/link";
import { Suspense } from "react";

import { CaseStatusBadge, CategoryBadge, UrgencyBadge, VerdictBadge } from "@/components/badges";
import { QuotePostDiagram } from "@/components/rebuttal-visuals";
import { RebuttalXLogo } from "@/components/rebuttalx-logo";
import { ButtonLink, Card, Container, Skeleton } from "@/components/ui";
import { listFeaturedCases, listUrgentAlerts } from "@/lib/cases/public";
import { NARRATIVE_CATEGORIES } from "@/lib/constants/categories";
import { COVERAGE_SCOPE, OPERATING_HOURS } from "@/lib/constants/site";
import { formatDate } from "@/lib/format";
import type { FactVerdict, NarrativeCategory } from "@/types/database";

const CATEGORY_BLURBS: Record<NarrativeCategory, string> = {
  "public-safety-unrest": "Fabricated attacks, staged incidents and calls to gather that risk real-world violence.",
  "politics-governance": "False claims about elections, officials, laws and public institutions.",
  "economy-cost-of-living": "Invented price hikes, subsidy cuts, bank runs and fake economic policies.",
  "health-public-services": "Dangerous health advice, fake outbreaks and false public alerts.",
  "manipulated-media": "Doctored images, deepfakes and real footage shared out of context.",
  "viral-rumors-community": "Rumours that inflame tensions between communities or target groups.",
};

const STEPS = [
  { title: "Capture", body: "Screenshot or record the false post or comment on X: picture, screenshot or video." },
  { title: "Counterproof", body: "Add the fact that disproves it, with links to official records or original sources." },
  { title: "Verify", body: "We extract the claim, locate the original post and check your counterproof against primary sources." },
  { title: "Human approval", body: "A reviewer approves, edits or rejects the draft. Nothing is published without them." },
  { title: "Quote-post rebuttal", body: "We quote the original post on X with a calm, sourced correction, in the language it spread in." },
] as const;

const SAMPLES: { category: NarrativeCategory; verdict: FactVerdict; claim: string; fact: string; kind: string }[] = [
  {
    category: "manipulated-media",
    verdict: "out_of_context",
    claim: "Video shows crowds storming the central station “tonight”.",
    fact: "Reverse search shows the clip was filmed at a 2019 concert in another country.",
    kind: "Video capture",
  },
  {
    category: "health-public-services",
    verdict: "false",
    claim: "Screenshot claims tap water in the north district is contaminated.",
    fact: "Water authority lab results published the same day show normal readings across all districts.",
    kind: "Screenshot",
  },
  {
    category: "economy-cost-of-living",
    verdict: "misleading",
    claim: "Post says fuel subsidies end next week for all households.",
    fact: "The official gazette limits the change to commercial fleets; household subsidies are unchanged.",
    kind: "Screenshot + gazette PDF",
  },
];

export default function HomePage() {
  return (
    <>
      <section className="relative overflow-hidden bg-night text-white">
        {/* Subtle cobalt glow; decorative only. */}
        <div aria-hidden className="pointer-events-none absolute -top-40 right-0 size-[36rem] rounded-full bg-brand-600/20 blur-3xl" />
        <Container className="relative grid gap-10 py-16 lg:grid-cols-[1.4fr_1fr] lg:py-24">
          <div>
            <RebuttalXLogo tone="dark" size="lg" />
            <p className="mt-6 inline-flex items-center gap-2 rounded-full bg-white/5 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-brand-300 ring-1 ring-line-dark">
              Across Africa · Evidence first · Human-approved
            </p>
            <h1 className="mt-4 max-w-3xl text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">
              Answer false narratives on X with verified facts.
            </h1>
            <p className="mt-5 max-w-2xl text-lg text-slate-300">
              Send a capture of the false post and the fact that disproves it. We check it against primary sources, a
              reviewer approves the rebuttal, and we publish a calm, sourced quote post in the language it spread in.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/submit" variant="signal" size="lg">Submit a false narrative</ButtonLink>
              <ButtonLink href="/tracker" variant="secondary" size="lg">See verified rebuttals</ButtonLink>
            </div>
          </div>
          <div className="rounded-2xl bg-white/[0.03] p-6 ring-1 ring-line-dark">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-300">High-urgency narratives</h2>
            <Suspense fallback={<div className="mt-4 space-y-3"><Skeleton className="h-16 bg-white/10" /><Skeleton className="h-16 bg-white/10" /></div>}>
              <UrgentAlerts />
            </Suspense>
            <Link href="/escalate" className="mt-4 inline-block text-sm font-semibold text-brand-300 hover:underline">
              Report a risk of unrest or harm →
            </Link>
          </div>
        </Container>
      </section>

      <section className="py-16">
        <Container>
          <div className="grid items-center gap-8 md:grid-cols-[1fr_16rem]">
            <div>
              <h2 className="text-2xl font-bold">How a rebuttal trigger works</h2>
              <p className="mt-2 max-w-2xl text-slate-600">
                Every rebuttal answers one specific false post, in public, with its sources attached and a human
                reviewer&apos;s sign-off.
              </p>
            </div>
            <QuotePostDiagram className="mx-auto w-full max-w-xs md:max-w-none" />
          </div>
          <ol className="mt-8 grid gap-4 md:grid-cols-5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
                <span className="grid size-8 place-items-center rounded-full bg-brand-600 text-sm font-bold text-white">{i + 1}</span>
                <h3 className="mt-3 font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-slate-600">{s.body}</p>
              </li>
            ))}
          </ol>
          <div className="mt-8">
            <ButtonLink href="/submit" variant="signal">Trigger a Rebuttal</ButtonLink>
          </div>
        </Container>
      </section>

      <section className="bg-white py-16">
        <Container>
          <div className="flex items-end justify-between gap-4">
            <h2 className="text-2xl font-bold">Featured narratives</h2>
            <Link href="/tracker" className="text-sm font-semibold text-brand-700 hover:underline">Open the tracker →</Link>
          </div>
          <Suspense fallback={<div className="mt-6 grid gap-4 md:grid-cols-2"><Skeleton className="h-40" /><Skeleton className="h-40" /></div>}>
            <FeaturedNarratives />
          </Suspense>
        </Container>
      </section>

      <section className="py-16">
        <Container>
          <h2 className="text-2xl font-bold">Narrative categories</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {NARRATIVE_CATEGORIES.map((c) => (
              <Link key={c.slug} href={`/tracker?category=${c.slug}`} className="group rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:ring-brand-600">
                <h3 className="font-semibold group-hover:text-brand-700">{c.label}</h3>
                <p className="mt-1 text-sm text-slate-600">{CATEGORY_BLURBS[c.slug]}</p>
              </Link>
            ))}
          </div>
        </Container>
      </section>

      <section className="bg-white py-16">
        <Container>
          <h2 className="text-2xl font-bold">What an evidence card looks like</h2>
          <p className="mt-2 text-sm text-slate-600">Illustrative examples using fictional scenarios, not real cases.</p>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {SAMPLES.map((s) => (
              <Card key={s.claim} className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Sample</span>
                  <CategoryBadge category={s.category} />
                </div>
                <div className="grid aspect-video place-items-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-500">{s.kind}</div>
                <p className="text-sm"><span className="font-semibold">Claim:</span> {s.claim}</p>
                <VerdictBadge verdict={s.verdict} />
                <p className="text-sm text-slate-700"><span className="font-semibold">Fact:</span> {s.fact}</p>
              </Card>
            ))}
          </div>
        </Container>
      </section>

      <section className="py-16">
        <Container className="grid gap-8 lg:grid-cols-2">
          <div>
            <h2 className="text-2xl font-bold">Trust & methodology</h2>
            <ul className="mt-4 space-y-3 text-slate-700">
              <li><strong>Primary sources first.</strong> Verdicts cite official records, original footage or published data, never other social posts.</li>
              <li><strong>Human in the loop.</strong> AI helps extract claims and draft text; a trained reviewer approves every rebuttal before anything is posted.</li>
              <li><strong>Calm, factual tone.</strong> We correct claims without insults, and we never target private individuals.</li>
              <li><strong>Transparent corrections.</strong> If we get something wrong, <Link className="text-brand-700 underline" href="/feedback">tell us</Link>. Corrections are reviewed and logged.</li>
              <li><strong>Official channels only.</strong> We use the official X API. No scraping, no access-control bypassing.</li>
            </ul>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
            <Card>
              <h3 className="font-semibold">Operating & response hours</h3>
              <dl className="mt-3 space-y-2 text-sm">
                {OPERATING_HOURS.map((h) => (
                  <div key={h.label} className="flex justify-between gap-4">
                    <dt className="text-slate-500">{h.label}</dt>
                    <dd className="text-right font-medium">{h.value}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Card>
              <h3 className="font-semibold">Coverage scope</h3>
              <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-slate-700">
                {COVERAGE_SCOPE.map((s) => <li key={s}>{s}</li>)}
              </ul>
              <p className="mt-3 text-sm">
                Questions? <Link className="font-semibold text-brand-700 hover:underline" href="/contact">Contact the team</Link>.
              </p>
            </Card>
          </div>
        </Container>
      </section>

      <section className="bg-night">
        <Container className="flex flex-col items-start justify-between gap-4 py-10 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-2xl font-bold text-white">Seen something false spreading?</h2>
            <p className="text-slate-300">Bring the capture and the fact. It takes about three minutes.</p>
          </div>
          <ButtonLink href="/submit" variant="signal" size="lg">Submit a false narrative</ButtonLink>
        </Container>
      </section>
    </>
  );
}

async function UrgentAlerts() {
  const alerts = await listUrgentAlerts().catch(() => []);
  if (alerts.length === 0) {
    return <p className="mt-4 text-sm text-brand-100">No active high-urgency narratives right now.</p>;
  }
  return (
    <ul className="mt-4 space-y-3">
      {alerts.map((a) => (
        <li key={a.id} className="rounded-lg bg-white p-3 text-ink">
          <div className="flex flex-wrap items-center gap-2">
            <UrgencyBadge urgency={a.urgency} />
            <span className="font-mono text-xs text-slate-500">{a.case_ref}</span>
          </div>
          <Link href={`/tracker?q=${a.case_ref}`} className="mt-1 line-clamp-2 block text-sm font-medium hover:underline">
            {a.claim_summary}
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function FeaturedNarratives() {
  const cases = await listFeaturedCases().catch(() => []);
  if (cases.length === 0) {
    return (
      <p className="mt-6 rounded-xl bg-slate-50 p-6 text-sm text-slate-600 ring-1 ring-slate-200">
        Verified and published rebuttals will be featured here.
      </p>
    );
  }
  return (
    <div className="mt-6 grid gap-4 md:grid-cols-2">
      {cases.map((c) => (
        <Link key={c.id} href={`/tracker?q=${c.case_ref}`} className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:ring-brand-600">
          <div className="flex flex-wrap items-center gap-2">
            <CaseStatusBadge status={c.status} />
            <CategoryBadge category={c.category} />
          </div>
          <p className="mt-3 line-clamp-2 font-semibold">{c.claim_summary}</p>
          <div className="mt-3 flex items-center justify-between gap-2">
            {c.assessment ? <VerdictBadge verdict={c.assessment.verdict} /> : <span className="text-xs text-slate-500">Fact-check in progress</span>}
            <span className="text-xs text-slate-500">{formatDate(c.published_at ?? c.created_at)}</span>
          </div>
        </Link>
      ))}
    </div>
  );
}
