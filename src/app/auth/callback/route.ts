import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/validation/schemas";

/**
 * GET /auth/callback
 * Handles email-confirmation / magic links from Supabase Auth:
 *   - PKCE flow:      ?code=...&next=/path
 *   - token-hash flow ?token_hash=...&type=signup|email|recovery|...&next=/path
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const next = safeNextPath(searchParams.get("next"));
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  const supabase = await createClient();
  let errorMessage: string | null = "Missing confirmation code.";

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    errorMessage = error?.message ?? null;
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    errorMessage = error?.message ?? null;
  }

  if (errorMessage) {
    const url = new URL("/login", origin);
    url.searchParams.set("error", "The confirmation link is invalid or has expired. Please sign in or request a new link.");
    return NextResponse.redirect(url);
  }
  return NextResponse.redirect(new URL(next, origin));
}
