import { z } from "zod";

import { BILLING_INTERVALS, PAID_TIERS, SUBSCRIPTION_TIERS } from "@/lib/billing/plans";

/** POST /api/billing/checkout */
export const checkoutRequestSchema = z.object({
  tier: z.enum(PAID_TIERS),
  interval: z.enum(BILLING_INTERVALS),
});
export type CheckoutRequestBody = z.infer<typeof checkoutRequestSchema>;

export type BillingApiResponse = { ok: true; url: string } | { ok: false; error: string };

/** Admin manual plan override (/admin/billing). */
export const planOverrideSchema = z.object({
  user_id: z.uuid(),
  tier: z.enum(SUBSCRIPTION_TIERS),
  /** Days until the complimentary plan ends; empty = open-ended. */
  days: z
    .union([z.literal(""), z.coerce.number().int().min(1).max(730)])
    .optional()
    .transform((v) => (v === "" || v === undefined ? null : v)),
  note: z.string().trim().max(500).optional().transform((v) => v || null),
});
