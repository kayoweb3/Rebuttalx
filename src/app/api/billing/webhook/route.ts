import { NextResponse } from "next/server";

import {
  handleLemonSqueezyEvent,
  lemonSqueezyEnvelope,
  recordLemonSqueezyEvent,
  verifyLemonSqueezySignature,
  webhookEventKey,
} from "@/lib/billing/lemonsqueezy-webhook";
import { serverEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { requestNow } from "@/lib/time";

const MAX_BODY_BYTES = 256 * 1024;

/**
 * POST /api/billing/webhook (Lemon Squeezy).
 * 1. HMAC-SHA256 of the raw body vs `X-Signature` (timing-safe) → 401
 * 2. Idempotency: sha256(raw body) in billing_events → 200 duplicate
 * 3. Apply with the admin client (allowed after signature verification)
 * Lemon Squeezy retries non-2xx responses, so only real failures return 5xx.
 */
export async function POST(request: Request) {
  const secret = serverEnv().billing.lemonsqueezy.webhookSecret;
  if (!secret) return NextResponse.json({ ok: false, error: "Billing webhook not configured" }, { status: 503 });

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: "Payload too large" }, { status: 413 });
  }
  if (!verifyLemonSqueezySignature(raw, request.headers.get("x-signature"), secret)) {
    return NextResponse.json({ ok: false, error: "Invalid signature" }, { status: 401 });
  }

  let parsed;
  try {
    parsed = lemonSqueezyEnvelope.safeParse(JSON.parse(raw));
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Unrecognised event" }, { status: 422 });

  const key = webhookEventKey(raw);
  const { data: seen } = await createAdminClient()
    .from("billing_events")
    .select("id")
    .eq("provider", "lemonsqueezy")
    .eq("event_key", key)
    .maybeSingle();
  if (seen) return NextResponse.json({ ok: true, duplicate: true });

  try {
    const outcome = await handleLemonSqueezyEvent(parsed.data, await requestNow());
    const fresh = await recordLemonSqueezyEvent(key, parsed.data, outcome);
    return NextResponse.json({ ok: true, duplicate: !fresh, outcome: outcome.kind });
  } catch (err) {
    console.error("[billing] webhook failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: "Temporary failure" }, { status: 500 });
  }
}
