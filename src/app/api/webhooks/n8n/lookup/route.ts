import { NextResponse } from "next/server";

import { xPostsLookupEvent, type XPostsLookupResponse } from "@/lib/n8n/contracts";
import { receiveSignedWebhook } from "@/lib/n8n/receive";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Signed, read-only dedupe lookup for the X monitor (CLAUDE.md §5.4c).
 * Returns which X post IDs are already stored in x_posts, and which of those
 * were already rebutted, so n8n skips them before scoring/clustering.
 * Exposes only IDs the caller sent; no post content.
 */
export async function POST(request: Request) {
  const received = await receiveSignedWebhook(request, xPostsLookupEvent, { dedupe: false });
  if (!received.ok) return received.response;
  const ids = [...new Set(received.event.data.x_post_ids)];

  const { data, error } = await createAdminClient()
    .from("x_posts")
    .select("x_post_id, rebuttal_published")
    .in("x_post_id", ids);
  if (error) return NextResponse.json({ ok: false, error: "Lookup failed" }, { status: 500 });

  const body: XPostsLookupResponse = {
    ok: true,
    known: (data ?? []).map((r) => r.x_post_id),
    rebutted: (data ?? []).filter((r) => r.rebuttal_published).map((r) => r.x_post_id),
  };
  return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}
