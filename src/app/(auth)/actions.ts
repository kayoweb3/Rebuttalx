"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { publicEnv } from "@/lib/env";
import { TURNSTILE_FIELD } from "@/lib/security/turnstile";
import { createClient } from "@/lib/supabase/server";
import {
  loginFormSchema,
  safeNextPath,
  signupFormSchema,
  type FormState,
} from "@/lib/validation/schemas";

/**
 * Turnstile token for Supabase Auth's own CAPTCHA check (Auth → Bot and Abuse
 * Protection). Supabase verifies it server-side; we must NOT verify it here
 * too, because tokens are single-use. Undefined when the widget is disabled.
 */
function captchaTokenOf(formData: FormData): string | undefined {
  const v = formData.get(TURNSTILE_FIELD);
  return typeof v === "string" && v.length > 0 && v.length <= 2048 ? v : undefined;
}

const CAPTCHA_MESSAGE = "Please complete the verification check and try again.";

function isCaptchaError(error: { code?: string; message?: string }): boolean {
  return error.code === "captcha_failed" || /captcha/i.test(error.message ?? "");
}

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginFormSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") ?? undefined,
  });
  if (!parsed.success) {
    return { status: "error", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { captchaToken: captchaTokenOf(formData) },
  });
  if (error) {
    if (isCaptchaError(error)) return { status: "error", message: CAPTCHA_MESSAGE };
    return {
      status: "error",
      message:
        error.code === "email_not_confirmed"
          ? "Please confirm your email address first. Check your inbox for the link."
          : "Incorrect email or password.",
    };
  }

  redirect(safeNextPath(parsed.data.next));
}

export async function signUp(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signupFormSchema.safeParse({
    display_name: formData.get("display_name") ?? undefined,
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") ?? undefined,
  });
  if (!parsed.success) {
    return { status: "error", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }

  const next = safeNextPath(parsed.data.next);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // Only display_name is read from metadata by the signup trigger; role is never taken from it.
      data: parsed.data.display_name ? { display_name: parsed.data.display_name } : undefined,
      emailRedirectTo: `${publicEnv.siteUrl}/auth/callback?next=${encodeURIComponent(next)}`,
      captchaToken: captchaTokenOf(formData),
    },
  });
  if (error) {
    if (isCaptchaError(error)) return { status: "error", message: CAPTCHA_MESSAGE };
    return { status: "error", message: error.message };
  }

  // Email confirmation disabled → session exists immediately.
  if (data.session) redirect(next);

  return {
    status: "success",
    message: "Check your email to confirm your account. The link signs you in and brings you back here.",
  };
}
