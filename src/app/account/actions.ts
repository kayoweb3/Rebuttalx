"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { profileFormSchema, type FormState } from "@/lib/validation/schemas";

export async function updateProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: "Your session expired. Please sign in again." };

  const parsed = profileFormSchema.safeParse({
    display_name: formData.get("display_name") ?? undefined,
    x_handle: formData.get("x_handle") ?? undefined,
    notify_opt_in: formData.get("notify_opt_in") === "on",
  });
  if (!parsed.success) {
    return { status: "error", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }

  // RLS: own row only; the role column is protected by a DB trigger.
  const { error } = await supabase
    .from("profiles")
    .update({
      display_name: parsed.data.display_name ?? null,
      x_handle: parsed.data.x_handle ?? null,
      notify_opt_in: parsed.data.notify_opt_in,
    })
    .eq("id", user.id);

  if (error) return { status: "error", message: "Could not save your profile. Please try again." };

  refresh();
  return { status: "success", message: "Profile saved." };
}
