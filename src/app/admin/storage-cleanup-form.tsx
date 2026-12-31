"use client";

import { useActionState } from "react";

import { ActionFeedback } from "@/components/action-feedback";
import { SubmitButton } from "@/components/submit-button";
import { initialAdminState } from "@/lib/admin/schemas";

import { deleteOrphanUploads } from "./maintenance-actions";

export function StorageCleanupForm({ count }: { count: number }) {
  const [state, action] = useActionState(deleteOrphanUploads, initialAdminState);
  if (count === 0 && state.status === "idle") return <p className="text-sm text-verified-ink">Nothing to clean up.</p>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <SubmitButton size="sm" variant="secondary" pendingText="Deleting…">
        Delete {count} orphaned file{count === 1 ? "" : "s"} now
      </SubmitButton>
      <ActionFeedback state={state} />
    </form>
  );
}
