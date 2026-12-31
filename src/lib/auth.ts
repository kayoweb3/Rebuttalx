import "server-only";

import type { User } from "@supabase/supabase-js";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import type { Profile, UserRole } from "@/types/database";

export type AuthContext = { user: User; profile: Profile };

/**
 * Returns the verified user and their profile, or null.
 * Uses getUser() (validated by Supabase Auth), never getSession().
 */
export async function getAuthContext(): Promise<AuthContext | null> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();
  if (!profile) return null;

  return { user, profile };
}

const ROLE_RANK: Record<UserRole, number> = { user: 0, reviewer: 1, admin: 2 };

export function hasRole(profile: Pick<Profile, "role">, minimum: UserRole): boolean {
  return ROLE_RANK[profile.role] >= ROLE_RANK[minimum];
}

export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** Throws AuthError(401/403) unless the caller has at least `minimum` role. */
export async function requireRole(minimum: UserRole): Promise<AuthContext> {
  const ctx = await getAuthContext();
  if (!ctx) throw new AuthError(401, "Authentication required");
  if (!hasRole(ctx.profile, minimum)) throw new AuthError(403, `Requires role: ${minimum}`);
  return ctx;
}

// ---------------------------------------------------------------------------
// Staff guards (reviewer/admin). Each re-verifies with getUser() + profiles.role.
// ---------------------------------------------------------------------------

/**
 * For Server Component pages (call inside <Suspense>). Redirects:
 *   no session → /login?next=…   ·   insufficient role → /account?error=forbidden
 */
export async function requireStaffPage(next: string, minimum: "reviewer" | "admin" = "reviewer"): Promise<AuthContext> {
  const ctx = await getAuthContext();
  if (!ctx) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (!hasRole(ctx.profile, minimum)) redirect("/account?error=forbidden");
  return ctx;
}

export type GuardResult =
  | { ok: true; ctx: AuthContext }
  | { ok: false; status: 401 | 403; error: string };

/** For Server Actions and Route Handlers: never throws, never redirects. */
export async function authorizeStaff(minimum: "reviewer" | "admin" = "reviewer"): Promise<GuardResult> {
  const ctx = await getAuthContext();
  if (!ctx) return { ok: false, status: 401, error: "Authentication required" };
  if (!hasRole(ctx.profile, minimum)) return { ok: false, status: 403, error: `Requires role: ${minimum}` };
  return { ok: true, ctx };
}
