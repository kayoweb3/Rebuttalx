import "server-only";

import { serverEnv } from "@/lib/env";

import { lemonSqueezyProvider } from "./lemonsqueezy";
import { stripeProvider } from "./stripe";
import type { BillingProviderAdapter } from "./types";

export const BILLING_PROVIDERS: Record<BillingProviderAdapter["id"], BillingProviderAdapter> = {
  lemonsqueezy: lemonSqueezyProvider,
  stripe: stripeProvider,
};

/** The provider new checkouts use (`BILLING_PROVIDER`, default lemonsqueezy). */
export function checkoutProvider(): BillingProviderAdapter {
  return BILLING_PROVIDERS[serverEnv().billing.provider];
}

export { BillingProviderError } from "./types";
export type { BillingProviderAdapter, CheckoutRequest } from "./types";
