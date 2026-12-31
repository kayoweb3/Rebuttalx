import { reportGeneratedEvent } from "@/lib/n8n/contracts";
import { callbackHandler } from "@/lib/n8n/route-handler";

/** CLAUDE.md §5.5: the report_url sent in case.intake. Same pipeline as /callback. */
export const POST = callbackHandler(reportGeneratedEvent);
