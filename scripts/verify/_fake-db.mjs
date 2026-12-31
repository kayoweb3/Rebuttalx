// Minimal in-memory stand-in for the Supabase admin client, enough for
// src/lib/n8n/callbacks.ts to run unchanged in verification scripts.
export const tables = {};
let seq = 0;

class Query {
  constructor(table) {
    this.table = table;
    this.filters = [];
    this.op = "select";
    this.payload = null;
    this.wantRows = false;
    this.orderBy = null;
    this.max = null;
  }
  rows() {
    return (tables[this.table] ??= []);
  }
  select() {
    if (this.op !== "select") this.wantRows = true;
    return this;
  }
  update(patch) { this.op = "update"; this.payload = patch; return this; }
  insert(row) { this.op = "insert"; this.payload = Array.isArray(row) ? row : [row]; return this; }
  upsert(row, opts = {}) {
    this.op = "insert";
    this.payload = Array.isArray(row) ? row : [row];
    this.conflict = opts.ignoreDuplicates ? opts.onConflict : null;
    return this;
  }
  eq(k, v) { this.filters.push((r) => r[k] === v); return this; }
  neq(k, v) { this.filters.push((r) => r[k] !== v); return this; }
  in(k, vs) { this.filters.push((r) => vs.includes(r[k])); return this; }
  gt(k, v) { this.filters.push((r) => r[k] > v); return this; }
  lt(k, v) { this.filters.push((r) => r[k] < v); return this; }
  gte(k, v) { this.filters.push((r) => r[k] >= v); return this; }
  is(k, v) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
  not() { return this; }
  order(k, { ascending = true } = {}) { this.orderBy = [k, ascending]; return this; }
  limit(n) { this.max = n; return this; }
  run() {
    if (this.op === "insert") {
      const key = this.conflict;
      const fresh = key ? this.payload.filter((r) => !this.rows().some((x) => x[key] === r[key])) : this.payload;
      const stamp = new Date().toISOString();
      const created = fresh.map((r) => ({ id: `row-${++seq}`, status: "pending", attempts: 0, created_at: stamp, updated_at: stamp, ...r }));
      this.rows().push(...created);
      return { data: created, error: null };
    }
    let matched = this.rows().filter((r) => this.filters.every((f) => f(r)));
    if (this.op === "update") {
      matched.forEach((r) => Object.assign(r, this.payload));
      return { data: matched, error: null };
    }
    if (this.orderBy) {
      const [k, asc] = this.orderBy;
      matched = [...matched].sort((a, b) => (a[k] > b[k] ? 1 : -1) * (asc ? 1 : -1));
    }
    if (this.max !== null) matched = matched.slice(0, this.max);
    return { data: matched, error: null };
  }
  async maybeSingle() { const { data } = this.run(); return { data: data[0] ?? null, error: null }; }
  async single() { const { data } = this.run(); return data[0] ? { data: data[0], error: null } : { data: null, error: { message: "no rows" } }; }
  then(resolve, reject) { return Promise.resolve(this.run()).then(resolve, reject); }
}

export function createAdminClient() {
  return {
    from: (t) => new Query(t),
    auth: { admin: { getUserById: async (id) => ({ data: { user: (tables.auth_users ?? []).find((u) => u.id === id) ?? null }, error: null }) } },
  };
}
export function reset(seed) {
  for (const k of Object.keys(tables)) delete tables[k];
  Object.assign(tables, structuredClone(seed));
}
