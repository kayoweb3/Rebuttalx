"use client";

import { useFormStatus } from "react-dom";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "./ui";

export function SubmitButton({
  children,
  pendingText = "Submitting…",
  variant,
  size,
}: { children: ReactNode; pendingText?: string } & Pick<ComponentProps<typeof Button>, "variant" | "size">) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} size={size} disabled={pending} aria-disabled={pending}>
      {pending ? pendingText : children}
    </Button>
  );
}
