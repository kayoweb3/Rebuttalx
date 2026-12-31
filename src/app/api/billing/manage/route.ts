import { NextResponse } from "next/server";

import { BILLING_PROVIDERS, BillingProviderError } from "@/lib/billing/providers";
import type { BillingApiResponse } from "@/lib/billing/schemas";
import { createClient } from "@/lib/supabase/server";

function json(body: BillingApiResponse, status: number) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** POST /api/billing/manage → { ok, url }: the provider's hosted page to update the card or cancel. */
export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ ok: false, error: "Please sign in." }, 401);

  const { data: sub } = await supabase.from("subscriptions").select("*").eq("profile_id", user.id).maybeSingle();
  if (!sub || sub.provider === "manual") {
    return json({ ok: false, error: "Your plan is managed by our team. Contact us to change it." }, 409);
  }
  try {
    return json({ ok: true, url: await BILLING_PROVIDERS[sub.provider].manageUrl(sub) }, 200);
  } catch (err) {
    const status = err instanceof BillingProviderError ? err.status : 500;
    return json({ ok: false, error: err instanceof BillingProviderError ? err.message : "Could not open billing management." }, status);
  }
}
