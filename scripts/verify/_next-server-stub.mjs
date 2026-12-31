// next/server stub for route checks: real NextResponse-like JSON responses, collected after() callbacks.
export const scheduled = [];
export function after(fn) { scheduled.push(fn); }
export const NextResponse = {
  json(body, init = {}) {
    return new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  },
};
