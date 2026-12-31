import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { publicEnv, serverEnv } from "@/lib/env";

/** Purpose-bound key so this token can't be confused with any other HMAC in the app. */
const sig = (profileId: string) =>
  createHmac("sha256", serverEnv().supabaseSecretKey).update(`tg247:unsubscribe:v1:${profileId}`).digest("base64url");

export function unsubscribeToken(profileId: string): string {
  return `${profileId}.${sig(profileId)}`;
}

/** Returns the profile id for a valid token, else null. */
export function verifyUnsubscribeToken(token: string | null): string | null {
  if (!token || token.length > 200) return null;
  const [id, given] = token.split(".");
  if (!id || !given || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const expected = Buffer.from(sig(id));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? id : null;
}

export function unsubscribeUrl(profileId: string): string {
  return `${publicEnv.siteUrl}/api/notifications/unsubscribe?token=${encodeURIComponent(unsubscribeToken(profileId))}`;
}
