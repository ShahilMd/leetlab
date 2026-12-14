"use client";

import Link from "next/link";
import { Alert, buttonClassName, Card, Spinner } from "@/components/ui";
import { useSession } from "@/lib/session";

const roadmap = [
  { label: "Gateway", detail: "Fastify · OpenAPI · gRPC to identity" },
  { label: "Identity", detail: "Argon2id · rotating refresh · CSRF" },
  { label: "Next", detail: "Problem catalog, sheets, execution" },
];

export default function HomePage() {
  const session = useSession();

  return (
    <div className="w-full max-w-3xl">
      <Card>
        <p className="text-xs font-semibold tracking-[0.12em] text-accent uppercase">
          Slice 1 · Identity
        </p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
          Pattern first. Then practice.
        </h1>
        <p className="mt-3 max-w-xl text-muted">
          A pattern-first practice lab for data structures and algorithms. Sign in to keep progress,
          or create an account to start with the first pattern set.
        </p>

        <div className="mt-6 min-h-12">
          {session.isPending ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Spinner /> Checking your session…
            </p>
          ) : session.isError ? (
            <Alert>Gateway unreachable: {session.error.message}</Alert>
          ) : session.data ? (
            <div className="rounded-lg border border-line bg-accent-soft px-4 py-3">
              <p className="font-semibold text-ink">
                Signed in as {session.data.name || session.data.email}
              </p>
              <p className="text-sm text-muted">
                {session.data.isVerified ? "Email verified" : "Email not verified yet"} ·{" "}
                {session.data.role}
              </p>
            </div>
          ) : (
            <div className="flex flex-wrap gap-3">
              <Link href="/register" className={buttonClassName("primary")}>
                Create account
              </Link>
              <Link href="/login" className={buttonClassName("secondary")}>
                Sign in
              </Link>
            </div>
          )}
        </div>

        <dl className="mt-8 grid gap-3 sm:grid-cols-3">
          {roadmap.map((item) => (
            <div key={item.label} className="rounded-xl border border-line bg-bg p-4">
              <dt className="text-sm font-semibold text-ink">{item.label}</dt>
              <dd className="mt-1 text-sm text-muted">{item.detail}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
