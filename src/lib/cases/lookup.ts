import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

/**
 * Resolves a public case reference (TG-YYMMDD-NNNNN) to its id, using the
 * caller's RLS client: only the caller's own cases or publicly visible
 * cases resolve. Returns null when not found or not visible.
 */
export async function resolveCaseRef(
  supabase: SupabaseClient<Database>,
  caseRef: string | undefined,
): Promise<{ id: string; case_ref: string } | null> {
  if (!caseRef) return null;
  const { data } = await supabase
    .from("cases")
    .select("id, case_ref")
    .eq("case_ref", caseRef)
    .maybeSingle();
  return data ?? null;
}
