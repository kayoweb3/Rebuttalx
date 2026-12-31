import { statusCallbackEvent } from "@/lib/n8n/contracts";
import { callbackHandler } from "@/lib/n8n/route-handler";

/** CLAUDE.md §5.4: the status_url sent in case.intake. Same pipeline as /callback. */
export const POST = callbackHandler(statusCallbackEvent);
