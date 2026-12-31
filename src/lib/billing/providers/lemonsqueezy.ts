import "server-only";

import type { PaidTier } from "@/lib/billing/plans";
import { serverEnv } from "@/lib/env";
import type { BillingInterval } from "@/types/database";

import { BillingProviderError, type BillingProviderAdapter } from "./types";

const API = "https://api.lemonsqueezy.com/v1";

function config() {
  return serverEnv().billing.lemonsqueezy;
}

export function lemonSqueezyVariantId(tier: PaidTier, interval: BillingInterval): string | undefined {
  return config().variants[tier][interval] || undefined;
}

/** Maps a Lemon Squeezy variant id back to our tier/interval. Never trust custom data for this. */
export function tierForVariant(variantId: string | number | null | undefined): { tier: PaidTier; interval: BillingInterval } | null {
  if (variantId === null || variantId === undefined || variantId === "") return null;
  const id = String(variantId);
  const variants = config().variants;
  for (const tier of ["pro", "organization"] as const) {
    for (const interval of ["monthly", "annual"] as const) {
      if (variants[tier][interval] === id) return { tier, interval };
    }
  }
  return null;
}

type JsonApi<T> = { data?: { id: string; attributes: T }; errors?: { detail?: string; title?: string }[] };

async function call<T>(path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<{ id: string; attributes: T }> {
  const key = config().apiKey;
  if (!key) throw new BillingProviderError("Lemon Squeezy is not configured.", 503);
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: init.method,
      headers: {
        accept: "application/vnd.api+json",
        "content-type": "application/vnd.api+json",
        authorization: `Bearer ${key}`,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
  } catch {
    throw new BillingProviderError("Could not reach Lemon Squeezy. Please try again.");
  }
  const json = (await res.json().catch(() => null)) as JsonApi<T> | null;
  if (!res.ok || !json?.data) {
    console.error("[lemonsqueezy]", path, res.status, json?.errors?.[0]?.detail ?? json?.errors?.[0]?.title);
    throw new BillingProviderError("Lemon Squeezy could not process the request. Please try again.");
  }
  return json.data;
}

export const lemonSqueezyProvider: BillingProviderAdapter = {
  id: "lemonsqueezy",
  label: "Lemon Squeezy",

  status(tier, interval) {
    const c = config();
    if (!c.apiKey) return { ready: false, reason: "LEMONSQUEEZY_API_KEY is not set." };
    if (!c.storeId) return { ready: false, reason: "LEMONSQUEEZY_STORE_ID is not set." };
    if (!c.webhookSecret) return { ready: false, reason: "LEMONSQUEEZY_WEBHOOK_SECRET is not set (payments would never activate a plan)." };
    if (tier && interval && !lemonSqueezyVariantId(tier, interval)) {
      return { ready: false, reason: `No Lemon Squeezy variant id configured for ${tier} (${interval}).` };
    }
    return { ready: true };
  },

  async createCheckout(req) {
    const variant = lemonSqueezyVariantId(req.tier, req.interval);
    const store = config().storeId;
    if (!variant || !store) throw new BillingProviderError("This plan isn't available yet.", 503);
    const data = await call<{ url: string }>("/checkouts", {
      method: "POST",
      body: {
        data: {
          type: "checkouts",
          attributes: {
            checkout_data: {
              email: req.email,
              // Custom values must be strings; user_id links every webhook to profiles.id.
              custom: { user_id: req.profileId, checkout_ref: req.reference },
            },
            product_options: { redirect_url: req.returnUrl, enabled_variants: [Number(variant)] },
          },
          relationships: {
            store: { data: { type: "stores", id: store } },
            variant: { data: { type: "variants", id: variant } },
          },
        },
      },
    });
    return { url: data.attributes.url };
  },

  async manageUrl(sub) {
    if (sub.provider_subscription_id) {
      try {
        // Signed portal URLs expire after 24 h, so always fetch a fresh one.
        const data = await call<{ urls?: { customer_portal?: string | null } }>(`/subscriptions/${encodeURIComponent(sub.provider_subscription_id)}`, { method: "GET" });
        if (data.attributes.urls?.customer_portal) return data.attributes.urls.customer_portal;
      } catch (err) {
        if (!config().portalUrl) throw err;
      }
    }
    if (config().portalUrl) return config().portalUrl as string;
    throw new BillingProviderError("No Lemon Squeezy subscription is linked yet.", 409);
  },
};
