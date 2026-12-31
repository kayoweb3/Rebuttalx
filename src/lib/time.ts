import "server-only";

import { connection } from "next/server";

/**
 * The current time, read at request time. Awaiting connection() first opts
 * the caller out of prerendering, so Next 16 (Cache Components) never bakes a
 * clock value into a static shell. Use this instead of Date.now()/new Date()
 * in Server Components and route handlers.
 */
export async function requestNow(): Promise<Date> {
  await connection();
  return new Date();
}
