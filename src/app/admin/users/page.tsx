import { Suspense } from "react";

import { RoleBadge } from "@/components/badges";
import { Alert, Button, Input, Skeleton } from "@/components/ui";
import { requireStaffPage } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { UserRole } from "@/types/database";

import { RoleForm } from "./role-form";

export const metadata = { title: "Users & roles" };

export default function UsersPage(props: PageProps<"/admin/users">) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Users & roles</h1>
        <p className="text-sm text-slate-600">Only admins can change roles. Every change is written to the audit log.</p>
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <UserList searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function UserList({ searchParams }: { searchParams: PageProps<"/admin/users">["searchParams"] }) {
  const ctx = await requireStaffPage("/admin/users", "admin");
  const q = one((await searchParams).q).trim().slice(0, 100);

  const supabase = await createClient();
  let query = supabase.from("profiles").select("id, display_name, x_handle, role, created_at").order("role").order("created_at", { ascending: false }).limit(200);
  if (q) query = query.or(`display_name.ilike.%${q.replace(/[%,()*]/g, "")}%,x_handle.ilike.%${q.replace(/[%,()*]/g, "")}%`);
  const { data: profiles, error } = await query;

  // Emails live in auth.users: read via the admin client AFTER the admin check above (CLAUDE.md §1).
  const emails = new Map<string, string>();
  try {
    const { data } = await createAdminClient().auth.admin.listUsers({ page: 1, perPage: 1000 });
    for (const u of data.users) if (u.email) emails.set(u.id, u.email);
  } catch {
    // Secret key missing or auth API unavailable: show names only.
  }

  return (
    <div className="space-y-4">
      <form action="/admin/users" method="get" role="search" className="flex gap-2">
        <Input name="q" type="search" defaultValue={q} placeholder="Search display name or X handle" aria-label="Search users" className="max-w-sm" />
        <Button type="submit" variant="secondary">Search</Button>
      </form>
      {error && <Alert tone="error">{error.message}</Alert>}
      <div className="overflow-x-auto rounded-xl bg-white ring-1 ring-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr><th className="px-4 py-2">User</th><th className="px-4 py-2">Email</th><th className="px-4 py-2">Joined</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Change role</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(profiles ?? []).map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-2">
                  <span className="font-medium">{p.display_name ?? "—"}</span>
                  {p.x_handle && <span className="ml-1 text-xs text-slate-500">@{p.x_handle}</span>}
                  {p.id === ctx.user.id && <span className="ml-1 text-xs font-semibold text-brand-700">(you)</span>}
                </td>
                <td className="px-4 py-2 text-slate-600">{emails.get(p.id) ?? "—"}</td>
                <td className="px-4 py-2 whitespace-nowrap text-slate-500">{formatDate(p.created_at)}</td>
                <td className="px-4 py-2"><RoleBadge role={p.role} /></td>
                <td className="px-4 py-2"><RoleForm userId={p.id} role={p.role as UserRole} self={p.id === ctx.user.id} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
