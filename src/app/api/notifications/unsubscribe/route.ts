import { NextResponse } from "next/server";

import { publicEnv } from "@/lib/env";
import { verifyUnsubscribeToken } from "@/lib/notifications/unsubscribe";
import { createAdminClient } from "@/lib/supabase/admin";

const page = (title: string, body: string, status = 200) =>
  new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:520px;margin:48px auto;padding:0 16px;color:#0f172a;line-height:1.5"><h1 style="font-size:20px">${title}</h1>${body}<p><a href="${publicEnv.siteUrl}/account">Open your account</a></p></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } },
  );

/**
 * GET shows a confirm button (mail scanners prefetch links, so GET never
 * changes anything). POST unsubscribes: from that button, or one-click from
 * the mail client (RFC 8058 List-Unsubscribe-Post). The signed token proves
 * which account, so no login is needed. Admin client: allowed after the
 * token's HMAC is verified; it only clears that profile's notify_opt_in.
 */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!verifyUnsubscribeToken(token)) return page("Link not valid", "<p>This unsubscribe link is invalid or incomplete. You can turn emails off in your account instead.</p>", 400);
  const action = `/api/notifications/unsubscribe?token=${encodeURIComponent(token ?? "")}`;
  return page(
    "Stop case update emails?",
    `<p>You'll stop getting emails about your rebuttal triggers. You can turn them back on in your account at any time.</p><form method="post" action="${action.replace(/"/g, "&quot;")}"><button type="submit" style="padding:8px 16px;font-weight:600">Unsubscribe</button></form>`,
  );
}

export async function POST(request: Request) {
  const profileId = verifyUnsubscribeToken(new URL(request.url).searchParams.get("token"));
  if (!profileId) return page("Link not valid", "<p>This unsubscribe link is invalid or incomplete.</p>", 400);
  const { error } = await createAdminClient().from("profiles").update({ notify_opt_in: false }).eq("id", profileId);
  if (error) return page("Something went wrong", "<p>Please try again, or turn emails off in your account.</p>", 500);
  return page("You're unsubscribed", "<p>You won't get any more case update emails.</p>");
}
