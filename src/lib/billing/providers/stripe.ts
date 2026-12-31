import "server-only";

import { serverEnv } from "@/lib/env";

import { BillingProviderError, type BillingProviderAdapter } from "./types";

/**
 * Stripe adapter: registered so the provider can be switched by env, but it
 * refuses checkouts until a Stripe webhook handler (Stripe-Signature, v1
 * HMAC-SHA256) exists to activate subscriptions. Taking a payment that never
 * upgrades the account is worse than not offering it.
 */
export const stripeProvider: BillingProviderAdapter = {
  id: "stripe",
  label: "Stripe",
  status() {
    if (!serverEnv().billing.stripe.secretKey) return { ready: false, reason: "STRIPE_SECRET_KEY is not set." };
    return { ready: false, reason: "Stripe checkout is not enabled yet: its webhook handler is still to be built." };
  },
  async createCheckout() {
    throw new BillingProviderError("Stripe checkout is not enabled yet.", 503);
  },
  async manageUrl() {
    throw new BillingProviderError("Stripe billing management is not enabled yet.", 503);
  },
};
