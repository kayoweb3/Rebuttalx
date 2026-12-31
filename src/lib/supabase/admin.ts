import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { serverEnv, supabasePublicConfig } from "@/lib/env";
import type { Database } from "@/types/database";

let adminClient: SupabaseClient<Database> | undefined;

/**
 * Privileged Supabase client using the SECRET key. It BYPASSES RLS.
 *
 * Only for trusted server-side paths that have already authorized the caller:
 *   - verified n8n callback routes (HMAC-checked)
 *   - creating signed Storage URLs for n8n / reviewers
 *   - admin-only operations after `requireRole('admin')`
 *
 * Never import this from a Client Component or pass its results unfiltered to
 * the browser. It holds no user session.
 */
export function createAdminClient(): SupabaseClient<Database> {
  if (!adminClient) {
    const { url } = supabasePublicConfig();
    adminClient = createClient<Database>(url, serverEnv().supabaseSecretKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }
  return adminClient;
}
