"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonClassName } from "@/components/ui";
import { useLogout, useSession } from "@/lib/session";

export function SiteHeader() {
  const router = useRouter();
  const session = useSession();
  const logout = useLogout();

  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-4">
      <Link href="/" className="text-base font-bold tracking-tight text-ink">
        Leet<span className="text-accent">Lab</span>
      </Link>

      <nav className="flex items-center gap-2">
        {session.isPending ? (
          <span className="text-sm text-muted">Checking session…</span>
        ) : session.data ? (
          <>
            <span className="hidden text-sm text-muted sm:inline">{session.data.email}</span>
            <Button
              variant="secondary"
              onClick={() => {
                logout.mutateAsync().then(
                  () => router.push("/"),
                  () => undefined,
                );
              }}
              disabled={logout.isPending}
            >
              Sign out
            </Button>
          </>
        ) : (
          <>
            <Link
              href="/login"
              className="rounded-lg px-3 py-2 text-sm font-semibold text-muted hover:text-ink"
            >
              Sign in
            </Link>
            <Link href="/register" className={buttonClassName("primary")}>
              Create account
            </Link>
          </>
        )}
      </nav>
    </header>
  );
}
