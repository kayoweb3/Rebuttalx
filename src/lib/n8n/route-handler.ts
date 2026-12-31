import "server-only";

import { NextResponse } from "next/server";
import type { z } from "zod";

import { processCallback } from "@/lib/n8n/callbacks";
import type { CallbackEvent } from "@/lib/n8n/contracts";
import { receiveSignedWebhook } from "@/lib/n8n/receive";

/**
 * POST handler factory for n8n callbacks: verify HMAC → zod → dedupe on
 * event_id → apply with the admin client → receipt log → JSON ack.
 * `schema` narrows which events a given URL accepts.
 */
export function callbackHandler(schema: z.ZodType<CallbackEvent>) {
  return async function POST(request: Request): Promise<NextResponse> {
    const received = await receiveSignedWebhook(request, schema);
    if (!received.ok) return received.response;

    const { event } = received;
    const outcome = await processCallback(event);
    return NextResponse.json(
      {
        ok: outcome.httpStatus === 200,
        event_id: event.event_id,
        ...(outcome.details?.duplicate ? { duplicate: true } : {}),
        ...(outcome.httpStatus === 200 ? {} : { error: outcome.message }),
        message: outcome.message,
        case_id: outcome.caseId ?? null,
        // x_monitor.discovered: lets workflow 03 alert only on genuinely new cases.
        ...(outcome.details && "case_created" in outcome.details ? { case_created: outcome.details.case_created === true } : {}),
      },
      { status: outcome.httpStatus },
    );
  };
}
