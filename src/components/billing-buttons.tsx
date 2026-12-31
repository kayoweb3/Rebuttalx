"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { PaidTier } from "@/lib/billing/plans";
import type { BillingApiResponse } from "@/lib/billing/schemas";
import type { BillingInterval } from "@/types/database";

import { Button } from "./ui";

async function postForUrl(path: string, body?: unknown): Promise<{ status: number; data: BillingApiResponse }> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = ((await res.json().catch(() => null)) ?? { ok: false, error: "Unexpected response." }) as BillingApiResponse;
  return { status: res.status, data };
}

/** Starts a hosted checkout. The plan only changes after the signed provider webhook arrives. */
export function CheckoutButton({ tier, interval, label, variant = "primary" }: { tier: PaidTier; interval: BillingInterval; label: string; variant?: "primary" | "signal" | "secondary" }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const { status, data } = await postForUrl("/api/billing/checkout", { tier, interval });
      if (status === 401) {
        router.push(`/login?next=${encodeURIComponent("/pricing")}`);
        return;
      }
      if (data.ok) {
        window.location.assign(data.url);
        return;
      }
      setError(data.error);
    } catch {
      setError("Network error. Please try again.");
    }
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant={variant} className="w-full" onClick={start} disabled={busy}>
        {busy ? "Opening checkout…" : label}
      </Button>
      {error && <p role="alert" className="text-xs font-medium text-danger-ink">{error}</p>}
    </div>
  );
}

/** Opens the provider's hosted page to update the card or cancel. */
export function ManageBillingButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    setError(null);
    try {
      const { data } = await postForUrl("/api/billing/manage");
      if (data.ok) {
        window.location.assign(data.url);
        return;
      }
      setError(data.error);
    } catch {
      setError("Network error. Please try again.");
    }
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="secondary" size="sm" onClick={open} disabled={busy}>
        {busy ? "Opening…" : "Manage or cancel billing"}
      </Button>
      {error && <p role="alert" className="text-xs font-medium text-danger-ink">{error}</p>}
    </div>
  );
}
