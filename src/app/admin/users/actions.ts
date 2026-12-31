"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { roleChangeSchema, type AdminActionState } from "@/lib/admin/schemas";
import { writeAuditLog } from "@/lib/audit";
import { authorizeStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

/** Admin-only. Uses the admin's own RLS client: profiles_update_admin + the role-protection trigger. */
export async function setUserRole(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const guard = await authorizeStaff("admin");
  if (!guard.ok) return { status: "error", message: guard.status === 401 ? "Session expired." : "Only admins can change roles." };

  const parsed = roleChangeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", message: "Invalid request.", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const { user_id, role } = parsed.data;
  if (user_id === guard.ctx.user.id && role !== "admin") {
    return { status: "error", message: "You can't remove your own admin role. Ask another admin." };
  }

  const supabase = await createClient();
  const { data: before } = await supabase.from("profiles").select("role").eq("id", user_id).maybeSingle();
  if (!before) return { status: "error", message: "User not found." };
  if (before.role === role) return { status: "success", message: "No change." };

  const { error } = await supabase.from("profiles").update({ role }).eq("id", user_id);
  if (error) return { status: "error", message: error.message };

  await writeAuditLog({ entity_type: "profile", entity_id: user_id, actor_id: guard.ctx.user.id, actor_kind: "admin", workflow_step: "admin", action: "profile.role_changed", status: "success", details: { from: before.role, to: role } });
  refresh();
  return { status: "success", message: `Role changed to ${role}.` };
}
