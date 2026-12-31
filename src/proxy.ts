import type { NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/middleware";

// Next.js 16: `middleware.ts` is deprecated and renamed to `proxy.ts`.
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Skip static assets, image optimization, and machine-to-machine webhooks
     * (n8n callbacks authenticate with HMAC, not cookies; skipping them also
     * avoids the proxy's request-body buffering).
     */
    "/((?!_next/static|_next/image|favicon.ico|api/webhooks|api/billing/webhook|api/cron|api/notifications/unsubscribe|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
