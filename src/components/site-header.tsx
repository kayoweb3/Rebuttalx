import Link from "next/link";
import { Suspense } from "react";

import { getAuthContext, hasRole } from "@/lib/auth";
import { NAV_LINKS } from "@/lib/constants/site";

import { RebuttalXLogo } from "./rebuttalx-logo";

import { buttonClass, Container, Skeleton } from "./ui";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-white/90 backdrop-blur">
      <Container className="flex h-16 items-center justify-between gap-4">
        <Link href="/" className="flex items-center rounded-md" aria-label="RebuttalX home">
          <RebuttalXLogo />
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={
                link.href === "/submit"
                  ? buttonClass("signal", "sm")
                  : "rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              }
            >
              {link.label}
            </Link>
          ))}
        </nav>
        <Suspense fallback={<Skeleton className="h-8 w-20" />}>
          <AuthNav />
        </Suspense>
      </Container>
      <nav aria-label="Mobile" className="flex gap-1 overflow-x-auto border-t border-slate-100 px-4 py-2 md:hidden">
        {NAV_LINKS.map((link) => (
          <Link key={link.href} href={link.href} className="shrink-0 rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100">
            {link.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}

/** Reads the session (request-time), so it streams in behind Suspense. */
async function AuthNav() {
  const ctx = await getAuthContext(); // getUser() + profile role

  if (!ctx) {
    return (
      <div className="flex items-center gap-2">
        <Link href="/login" className={buttonClass("ghost", "sm")}>
          Sign in
        </Link>
        <Link href="/signup" className={buttonClass("primary", "sm")}>
          Sign up
        </Link>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {hasRole(ctx.profile, "reviewer") && (
        <>
          <Link href="/review" className="rounded-md px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
            Review
          </Link>
          <Link href="/admin" className="rounded-md px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
            Admin
          </Link>
        </>
      )}
      <Link href="/account" className={buttonClass("secondary", "sm")}>
        My account
      </Link>
      <form action="/auth/signout" method="post">
        <button type="submit" className={buttonClass("ghost", "sm")}>
          Sign out
        </button>
      </form>
    </div>
  );
}
