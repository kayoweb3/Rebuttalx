// Fake admin client for orphan-cleanup checks: rpc(list_orphan_uploads) + storage.remove().
export const state = { orphans: {}, removed: [], failPaths: new Set(), rpcError: null, audit: [] };
export function createAdminClient() {
  return {
    rpc: async (fn, a) => {
      if (state.rpcError) return { data: null, error: { message: state.rpcError } };
      return { data: (state.orphans[a.p_bucket] ?? []).slice(0, a.p_limit), error: null };
    },
    storage: {
      from: (bucket) => ({
        remove: async (paths) => {
          const ok = paths.filter((p) => !state.failPaths.has(p));
          state.removed.push(...ok.map((p) => `${bucket}/${p}`));
          return { data: ok.map((name) => ({ name })), error: null };
        },
      }),
    },
    from: () => ({ insert: async (row) => { state.audit.push(row); return { error: null }; } }),
  };
}
