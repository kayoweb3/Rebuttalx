// Stub for next/server `after` in verification scripts: callbacks are collected and run manually.
export const scheduled = [];
export function after(fn) { scheduled.push(fn); }
