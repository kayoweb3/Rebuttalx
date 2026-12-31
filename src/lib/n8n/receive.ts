import "server-only";

import { NextResponse } from "next/server";
import type { z } from "zod";

import { serverEnv } from "@/lib/env";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from "@/lib/n8n/signature";
import { createAdminClient } from "@/lib/supabase/admin";

/** Largest callback body accepted (workflow.log with 100 entries fits easily). */
const MAX_BODY_BYTES = 1_000_000;

export type Received<T> =
  | { ok: true; event: T }
  | { ok: false; response: NextResponse };

const fail = (status: number, error: string, extra?: Record<string, unknown>) =>
  ({ ok: false as const, response: NextResponse.json({ ok: false, error, ...extra }, { status }) });

/**
 * Shared front half of every n8n -> Next.js route (CLAUDE.md §7):
 *   1. HMAC-SHA256 over "<timestamp>.<raw body>" with N8N_CALLBACK_SECRET, ±300 s  → 401
 *   2. JSON parse + zod contract validation                                           → 422
 *   3. (optional) idempotency on envelope.event_id via audit_workflow_logs           → 200 duplicate
 * Returns 503 when the secret is not configured, so n8n retries later instead of
 * the route silently accepting unsigned writes.
 */
export async function receiveSignedWebhook<S extends z.ZodType<{ event_id: string }>>(
  request: Request,
  schema: S,
  options: { dedupe: boolean } = { dedupe: true },
): Promise<Received<z.infer<S>>> {
  const secret = serverEnv().n8n.callbackSecret;
  if (!secret) return fail(503, "N8N_CALLBACK_SECRET is not configured");

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return fail(413, "Body too large");
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return fail(413, "Body too large");

  if (!verifySignature(secret, raw, request.headers.get(TIMESTAMP_HEADER), request.headers.get(SIGNATURE_HEADER))) {
    return fail(401, "Invalid or expired signature");
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return fail(422, "Body is not valid JSON");
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return fail(422, "Payload does not match the contract", {
      issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  const event = parsed.data as z.infer<S>;

  if (options.dedupe) {
    const { data: seen, error } = await createAdminClient()
      .from("audit_workflow_logs")
      .select("id")
      .eq("event_id", event.event_id)
      .limit(1);
    if (error) return fail(500, "Could not check idempotency"); // retryable
    if (seen && seen.length > 0) {
      return { ok: false, response: NextResponse.json({ ok: true, event_id: event.event_id, duplicate: true }) };
    }
  }

  return { ok: true, event };
}
