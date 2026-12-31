"use client";

import { useActionState } from "react";

import { ActionFeedback } from "@/components/action-feedback";
import { SubmitButton } from "@/components/submit-button";
import { Select } from "@/components/ui";
import { initialAdminState } from "@/lib/admin/schemas";
import type { UserRole } from "@/types/database";

import { setUserRole } from "./actions";

export function RoleForm({ userId, role, self }: { userId: string; role: UserRole; self: boolean }) {
  const [state, action] = useActionState(setUserRole, initialAdminState);
  if (self) return <span className="text-xs text-slate-500">Ask another admin</span>;
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="user_id" value={userId} />
      <Select name="role" defaultValue={role} aria-label="Role" className="w-32">
        <option value="user">User</option>
        <option value="reviewer">Reviewer</option>
        <option value="admin">Admin</option>
      </Select>
      <SubmitButton size="sm" variant="secondary" pendingText="…">Save</SubmitButton>
      <ActionFeedback state={state} />
    </form>
  );
}
