import { callbackEvent } from "@/lib/n8n/contracts";
import { callbackHandler } from "@/lib/n8n/route-handler";

/** Single endpoint for every n8n -> Next.js event (status, publication, monitor, logs, reports). */
export const POST = callbackHandler(callbackEvent);
