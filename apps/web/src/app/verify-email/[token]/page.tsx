"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Alert, buttonClassName, Card, Spinner } from "@/components/ui";
import { useVerifyEmail } from "@/lib/session";

export default function VerifyEmailPage() {
  const { token } = useParams<{ token: string }>();
  const verify = useVerifyEmail(token);

  return (
    <div className="w-full max-w-md">
      <Card>
        <p className="text-xs font-semibold tracking-[0.12em] text-accent uppercase">
          Email verification
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Confirm your address</h1>

        <div className="mt-6 min-h-24">
          {verify.isPending ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Spinner /> Verifying…
            </p>
          ) : verify.data?.ok ? (
            <div className="grid gap-4">
              <Alert kind="success">Email verified. You can sign in now.</Alert>
              <Link href="/login" className={buttonClassName("primary")}>
                Continue to sign in
              </Link>
            </div>
          ) : (
            <div className="grid gap-4">
              <Alert>
                {verify.data && !verify.data.ok
                  ? verify.data.message
                  : "That verification link is not valid. Ask for a new one below."}
              </Alert>
              <div className="flex flex-wrap gap-3">
                <Link href="/login" className={buttonClassName("secondary")}>
                  Sign in
                </Link>
                <Link href="/register" className={buttonClassName("ghost")}>
                  Register again
                </Link>
              </div>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
