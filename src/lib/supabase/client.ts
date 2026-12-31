import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabasePublicConfig } from "@/lib/env";
import type { Database } from "@/types/database";

export type TypedSupabaseClient = SupabaseClient<Database>;

/**
 * Supabase client for Client Components. Uses the publishable key, so every
 * query runs as the signed-in user (or anon) under RLS.
 * `createBrowserClient` returns a singleton in the browser.
 */
export function createClient(): TypedSupabaseClient {
  const { url, publishableKey } = supabasePublicConfig();
  return createBrowserClient<Database>(url, publishableKey);
}
