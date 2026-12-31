// Fake Supabase clients for the submitter-review route checks.
export const state = { user: null, rpcResult: null, rpcError: null, rpcCalls: [], audit: [] };
export async function createClient() {
  return {
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    rpc: async (fn, args) => { state.rpcCalls.push([fn, args]); return { data: state.rpcError ? null : state.rpcResult, error: state.rpcError }; },
  };
}
export function createAdminClient() {
  return {
    rpc: async () => ({ data: { allowed: true, hits: 1, retry_after: 1 }, error: null }),
    from: () => ({ insert: async (row) => { state.audit.push(row); return { error: null }; } }),
  };
}
