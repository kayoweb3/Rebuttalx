# RebuttalX

A pan-African false-narrative rebuttal and public-defense platform. Signed-in users submit a capture of a false X post plus the fact that disproves it. n8n and OpenAI analyse it and draft a calm, sourced rebuttal. A human reviewer approves it before it is published as an X quote post.

**Stack:** Next.js 16 (App Router) on Vercel · Supabase (Postgres, Auth, Storage) · n8n on Railway · OpenAI · X API v2 · Lemon Squeezy · Resend · Cloudflare Turnstile.

## Docs
- [`CLAUDE.md`](CLAUDE.md): architecture, data model, contracts, conventions and naming.
- [`docs/LIMITATIONS_AND_RUNBOOK.md`](docs/LIMITATIONS_AND_RUNBOOK.md): release checklist, limitations, smoke tests and operations.
- [`n8n/README.md`](n8n/README.md): n8n deployment on Railway and workflow import.

## Develop
```bash
npm install
cp .env.example .env.local   # fill in values; never commit .env.local
npm run dev                  # http://localhost:3000
npm run verify               # lint + type check + offline contract checks
```
Apply `supabase/migrations/*.sql` in order before first use.
