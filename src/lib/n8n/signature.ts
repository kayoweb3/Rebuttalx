import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_HEADER = "x-tg-signature";
export const TIMESTAMP_HEADER = "x-tg-timestamp";
const MAX_SKEW_SECONDS = 300;

/** HMAC-SHA256 over `${timestamp}.${rawBody}`, sent as `sha256=<hex>`. */
export function signPayload(secret: string, rawBody: string, timestamp: number): string {
  const digest = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return `sha256=${digest}`;
}

/** Headers for a Next.js -> n8n request. */
export function signedHeaders(secret: string, rawBody: string): Record<string, string> {
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    "content-type": "application/json",
    [TIMESTAMP_HEADER]: String(timestamp),
    [SIGNATURE_HEADER]: signPayload(secret, rawBody, timestamp),
  };
}

/**
 * Verifies an n8n -> Next.js callback. Always verify against the RAW body
 * (`await request.text()`) before JSON parsing.
 */
export function verifySignature(
  secret: string,
  rawBody: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!timestampHeader || !signatureHeader) return false;
  const timestamp = Number.parseInt(timestampHeader, 10);
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > MAX_SKEW_SECONDS) {
    return false;
  }
  const expected = Buffer.from(signPayload(secret, rawBody, timestamp));
  const received = Buffer.from(signatureHeader);
  return expected.length === received.length && timingSafeEqual(expected, received);
}
