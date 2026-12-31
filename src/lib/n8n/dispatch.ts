import "server-only";

import type { z } from "zod";

import { webhookAck } from "@/lib/n8n/contracts";
import { signedHeaders } from "@/lib/n8n/signature";

export type DispatchResult =
  | { status: "sent"; httpStatus: number; executionId: string | null }
  | { status: "skipped"; reason: string }
  | { status: "failed"; httpStatus: number | null; error: string };

const TIMEOUT_MS = 8_000;
const RETRY_DELAY_MS = 1_000;
/** Shorter second attempt keeps the worst case inside a serverless function budget (~15 s). */
const RETRY_TIMEOUT_MS = 5_000;

/**
 * Validates `event` against its contract schema, signs it with the outbound
 * secret and POSTs it to n8n. Never throws. Returns:
 *   - skipped: n8n not configured yet (URL or secret missing)
 *   - failed:  invalid payload, network error, timeout or non-2xx (after at
 *              most one retry when n8n was not reached)
 *   - sent:    2xx (execution id taken from the ack when n8n returns one)
 */
export async function dispatchToN8n<S extends z.ZodType>(options: {
  url: string | undefined;
  secret: string | undefined;
  schema: S;
  event: z.input<S>;
}): Promise<DispatchResult> {
  const { url, secret, schema, event } = options;
  if (!url || !secret) {
    return { status: "skipped", reason: "n8n webhook URL or N8N_OUTBOUND_SECRET not configured" };
  }

  const parsed = schema.safeParse(event);
  if (!parsed.success) {
    return {
      status: "failed",
      httpStatus: null,
      error: `Payload failed contract validation: ${parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
    };
  }

  const body = JSON.stringify(parsed.data);
  const first = await attempt(url, secret, body, TIMEOUT_MS);
  if (!first.retryable) return first.result;
  // One retry, only when n8n provably never received the request (connection
  // error, or Railway's proxy answering 502/504). Timeouts are NOT retried:
  // n8n may already be processing, and it does not dedupe event_id.
  await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  return (await attempt(url, secret, body, RETRY_TIMEOUT_MS)).result;
}

async function attempt(url: string, secret: string, body: string, timeoutMs: number): Promise<{ result: DispatchResult; retryable: boolean }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      // Re-signed per attempt: the timestamp must be fresh (300 s skew window).
      headers: signedHeaders(secret, body),
      body,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });

    if (!res.ok) {
      const text = (await res.text().catch(() => "")).slice(0, 300);
      return {
        result: { status: "failed", httpStatus: res.status, error: `n8n responded ${res.status}${text ? `: ${text}` : ""}` },
        retryable: res.status === 502 || res.status === 504,
      };
    }

    const ack = webhookAck.safeParse(await res.json().catch(() => null));
    return {
      result: { status: "sent", httpStatus: res.status, executionId: ack.success ? (ack.data.execution_id ?? null) : null },
      retryable: false,
    };
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    const message = timedOut
      ? `n8n did not respond within ${timeoutMs / 1000}s`
      : err instanceof Error
        ? err.message
        : "Unknown network error";
    return { result: { status: "failed", httpStatus: null, error: message }, retryable: !timedOut };
  }
}
