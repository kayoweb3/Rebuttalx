"use client";

import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Turnstile } from "@/components/turnstile";
import { Alert, Field, Input, Select, Textarea } from "@/components/ui";
import { INQUIRY_CATEGORIES, INQUIRY_CATEGORY_LABELS } from "@/lib/constants/forms";
import { initialFormState } from "@/lib/validation/schemas";

import { createInquiry } from "./actions";

export function ContactForm({ defaultName, defaultEmail }: { defaultName: string; defaultEmail: string }) {
  const [state, action] = useActionState(createInquiry, initialFormState);

  if (state.status === "success") {
    return <Alert tone="success" title="Message sent">{state.message}</Alert>;
  }

  const err = state.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-5">
      {state.message && <Alert tone="error">{state.message}</Alert>}
      <Field label="Topic" htmlFor="category" required error={err.category}>
        <Select id="category" name="category" defaultValue="general">
          {INQUIRY_CATEGORIES.map((c) => (
            <option key={c} value={c}>{INQUIRY_CATEGORY_LABELS[c]}</option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="contact_name" required error={err.contact_name}>
          <Input id="contact_name" name="contact_name" defaultValue={defaultName} maxLength={120} required />
        </Field>
        <Field label="Email" htmlFor="contact_email" required error={err.contact_email}>
          <Input id="contact_email" name="contact_email" type="email" defaultValue={defaultEmail} required />
        </Field>
        <Field label="Organisation" htmlFor="organization" error={err.organization}>
          <Input id="organization" name="organization" maxLength={200} />
        </Field>
        <Field label="Case reference" htmlFor="case_ref" error={err.case_ref}>
          <Input id="case_ref" name="case_ref" placeholder="TG-261213-00042" />
        </Field>
      </div>
      <Field label="Subject" htmlFor="subject" required error={err.subject}>
        <Input id="subject" name="subject" maxLength={200} required />
      </Field>
      <Field label="Message" htmlFor="message" required error={err.message}>
        <Textarea id="message" name="message" rows={6} maxLength={4000} required />
      </Field>
      <Turnstile action="inquiry" resetKey={state} />
      <SubmitButton pendingText="Sending…">Send enquiry</SubmitButton>
    </form>
  );
}
