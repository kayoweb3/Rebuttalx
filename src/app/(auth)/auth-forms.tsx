"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Turnstile } from "@/components/turnstile";
import { Alert, Field, Input } from "@/components/ui";
import { initialFormState } from "@/lib/validation/schemas";

import { signIn, signUp } from "./actions";

export function LoginForm() {
  const params = useSearchParams();
  const next = params.get("next") ?? "/account";
  const linkError = params.get("error");
  const [state, action] = useActionState(signIn, initialFormState);

  return (
    <form action={action} className="space-y-5" noValidate>
      {linkError && <Alert tone="error">{linkError}</Alert>}
      {state.message && <Alert tone="error">{state.message}</Alert>}
      <input type="hidden" name="next" value={next} />
      <Field label="Email" htmlFor="email" required error={state.fieldErrors?.email}>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" htmlFor="password" required error={state.fieldErrors?.password}>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
      {/* Fresh token after every attempt: Turnstile tokens are single-use. */}
      <Turnstile action="login" resetKey={state} />
      <SubmitButton pendingText="Signing in…">Sign in</SubmitButton>
      <p className="text-sm text-slate-600">
        New here?{" "}
        <Link className="font-semibold text-brand-700 hover:underline" href={`/signup?next=${encodeURIComponent(next)}`}>
          Create an account
        </Link>
      </p>
    </form>
  );
}

export function SignupForm() {
  const params = useSearchParams();
  const next = params.get("next") ?? "/account";
  const [state, action] = useActionState(signUp, initialFormState);

  if (state.status === "success") {
    return <Alert tone="success" title="Almost there">{state.message}</Alert>;
  }

  return (
    <form action={action} className="space-y-5" noValidate>
      {state.message && <Alert tone="error">{state.message}</Alert>}
      <input type="hidden" name="next" value={next} />
      <Field label="Display name" htmlFor="display_name" error={state.fieldErrors?.display_name} hint="Shown to reviewers, never published.">
        <Input id="display_name" name="display_name" autoComplete="nickname" maxLength={80} />
      </Field>
      <Field label="Email" htmlFor="email" required error={state.fieldErrors?.email}>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" htmlFor="password" required error={state.fieldErrors?.password} hint="At least 8 characters.">
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </Field>
      <Turnstile action="signup" resetKey={state} />
      <SubmitButton pendingText="Creating account…">Create account</SubmitButton>
      <p className="text-sm text-slate-600">
        Already have an account?{" "}
        <Link className="font-semibold text-brand-700 hover:underline" href={`/login?next=${encodeURIComponent(next)}`}>
          Sign in
        </Link>
      </p>
    </form>
  );
}
