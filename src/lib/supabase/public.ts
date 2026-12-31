import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { supabasePublicConfig } from "@/lib/env";
import type { Database } from "@/types/database";

/**
 * Cookie-less client with the publishable key: always queries as `anon`.
 * Use it for public pages (home, tracker) so they show exactly what RLS
 * allows the public to see, with no per-user data mixed in.
 */
export function createPublicClient(): SupabaseClient<Database> {
  const { url, publishableKey } = supabasePublicConfig();
  return createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
