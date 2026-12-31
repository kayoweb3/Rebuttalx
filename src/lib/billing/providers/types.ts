import type { PaidTier } from "@/lib/billing/plans";
import type { BillingInterval, Subscription } from "@/types/database";

export type CheckoutRequest = {
  profileId: string;
  /** Required by payment providers to issue receipts; never sent anywhere else. */
  email: string;
  tier: PaidTier;
  interval: BillingInterval;
  /** Where the provider sends the browser after payment. */
  returnUrl: string;
  /** Our idempotent checkout reference. */
  reference: string;
};

export type ProviderStatus = { ready: true } | { ready: false; reason: string };

/** One payment provider. Add a provider by implementing this and registering it in `index.ts`. */
export interface BillingProviderAdapter {
  readonly id: "lemonsqueezy" | "stripe";
  readonly label: string;
  status(tier?: PaidTier, interval?: BillingInterval): ProviderStatus;
  /** Returns the hosted checkout URL to redirect the browser to. */
  createCheckout(req: CheckoutRequest): Promise<{ url: string }>;
  /** Hosted page where the subscriber updates their card or cancels. */
  manageUrl(sub: Subscription): Promise<string>;
}

export class BillingProviderError extends Error {
  constructor(
    message: string,
    public readonly status: number = 502,
  ) {
    super(message);
    this.name = "BillingProviderError";
  }
}
