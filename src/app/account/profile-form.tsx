"use client";

import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Alert, Field, Input } from "@/components/ui";
import { initialFormState } from "@/lib/validation/schemas";

import { updateProfile } from "./actions";

export function ProfileForm({
  displayName,
  xHandle,
  notifyOptIn,
}: {
  displayName: string | null;
  xHandle: string | null;
  notifyOptIn: boolean;
}) {
  const [state, action] = useActionState(updateProfile, initialFormState);

  return (
    <form action={action} className="space-y-4">
      {state.message && <Alert tone={state.status === "success" ? "success" : "error"}>{state.message}</Alert>}
      <Field label="Display name" htmlFor="display_name" error={state.fieldErrors?.display_name}>
        <Input id="display_name" name="display_name" defaultValue={displayName ?? ""} maxLength={80} />
      </Field>
      <Field label="Your X handle" htmlFor="x_handle" error={state.fieldErrors?.x_handle} hint="Without the @. Lets reviewers recognise your submissions.">
        <Input id="x_handle" name="x_handle" defaultValue={xHandle ?? ""} maxLength={16} />
      </Field>
      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input type="checkbox" name="notify_opt_in" defaultChecked={notifyOptIn} className="mt-0.5 size-4 rounded border-slate-300" />
        <span>Email me status and publication updates for my cases.</span>
      </label>
      <SubmitButton pendingText="Saving…">Save profile</SubmitButton>
    </form>
  );
}
