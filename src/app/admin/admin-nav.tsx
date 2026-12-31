"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cx } from "@/components/ui";

const LINKS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/fact-bank", label: "Fact Bank" },
  { href: "/admin/triage", label: "Triage" },
  { href: "/admin/reports", label: "Reports" },
  { href: "/admin/billing", label: "Billing" },
  { href: "/admin/users", label: "Users & roles" },
  { href: "/review", label: "Review queue →" },
] as const;

export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin" className="flex flex-wrap gap-1 border-b border-slate-200 pb-3">
      {LINKS.map((l) => {
        const active = l.href === "/admin" ? pathname === "/admin" : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={cx("rounded-md px-3 py-1.5 text-sm font-semibold", active ? "bg-brand-900 text-white" : "text-slate-700 hover:bg-slate-100")}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
