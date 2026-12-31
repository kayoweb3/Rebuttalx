import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { supabasePublicConfig } from "@/lib/env";
import type { Database } from "@/types/database";

/**
 * Supabase client for Server Components, Server Actions and Route Handlers.
 * Runs as the signed-in user under RLS. Create one per request; never cache it.
 *
 * Auth checks must use `supabase.auth.getUser()` (verified against the Auth
 * server), never `getSession()` (unverified cookie contents).
 */
export async function createClient(): Promise<SupabaseClient<Database>> {
  // Cache Components (Next 16.3+): cookies() alone does not mark code as
  // request-time, since cookie-dependent UI can still be prerendered for
  // runtime prefetching. Supabase Auth reads Date.now() internally (token
  // expiry checks), which Next rejects during any prerender. connection()
  // defers everything below to a real request. Callers in Server Components
  // must sit inside <Suspense>; in Route Handlers / Server Actions it
  // resolves immediately.
  await connection();
  const cookieStore = await cookies();
  const { url, publishableKey } = supabasePublicConfig();

  return createServerClient<Database>(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot set cookies. Safe to ignore: src/proxy.ts
          // refreshes the session and writes cookies on every matched request.
        }
      },
    },
  });
}
