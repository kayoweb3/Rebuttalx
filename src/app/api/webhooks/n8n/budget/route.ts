import { NextResponse } from "next/server";

import { serverEnv } from "@/lib/env";
import { xBudgetCheckEvent, type XBudgetResponse } from "@/lib/n8n/contracts";
import { receiveSignedWebhook } from "@/lib/n8n/receive";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Shared X API budget (CLAUDE.md §6). n8n calls this before X reads/writes.
 * "post" = calls logged with x_api_endpoint "POST /2/tweets"; "read" = every
 * other X endpoint except media upload. Window: the current UTC day.
 * Usage is only as fresh as the workflow.log entries n8n has sent.
 */
export async function POST(request: Request) {
  const received = await receiveSignedWebhook(request, xBudgetCheckEvent, { dedupe: false });
  if (!received.ok) return received.response;
  const { kind, requested } = received.event.data;

  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const resetsAt = new Date(dayStart.getTime() + 86_400_000);

  const { data, error } = await createAdminClient()
    .from("audit_workflow_logs")
    .select("x_api_endpoint, x_api_calls")
    .gt("x_api_calls", 0)
    .gte("created_at", dayStart.toISOString())
    .limit(10_000);
  if (error) return NextResponse.json({ ok: false, error: "Could not read usage" }, { status: 500 });

  const isPost = (e: string | null) => (e ?? "").toUpperCase().startsWith("POST /2/TWEETS");
  const isMedia = (e: string | null) => (e ?? "").includes("/media/upload");
  const used = (data ?? [])
    .filter((r) => (kind === "post" ? isPost(r.x_api_endpoint) : !isPost(r.x_api_endpoint) && !isMedia(r.x_api_endpoint)))
    .reduce((s, r) => s + r.x_api_calls, 0);
  const { maxReadsPerDay, maxPostsPerDay } = serverEnv().xBudget;
  const limit = kind === "post" ? maxPostsPerDay : maxReadsPerDay;
  const remaining = Math.max(0, limit - used);

  const body: XBudgetResponse = {
    ok: true,
    kind,
    allowed: requested <= remaining,
    used,
    limit,
    remaining,
    resets_at: resetsAt.toISOString(),
  };
  return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}
