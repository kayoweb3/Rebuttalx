// Fake Supabase server client + next/navigation for auth-action checks.
export const calls = [];
export const next = { error: null, session: null };
export async function createClient() {
  return {
    auth: {
      signInWithPassword: async (args) => { calls.push(["signIn", args]); return { data: {}, error: next.error }; },
      signUp: async (args) => { calls.push(["signUp", args]); return { data: { session: next.session }, error: next.error }; },
    },
  };
}
export class RedirectSignal extends Error {}
export function redirect(to) { throw new RedirectSignal(to); }
