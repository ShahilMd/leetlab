"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { useLogin } from "@/lib/session";

export default function LoginPage() {
  const router = useRouter();
  const login = useLogin();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await login.mutateAsync({ email: email.trim(), password });
      router.push("/");
    } catch {
      // Rendered from `login.error` below.
    }
  }

  return (
    <div className="w-full max-w-md">
      <Card>
        <p className="text-xs font-semibold tracking-[0.12em] text-accent uppercase">
          Welcome back
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Sign in</h1>

        <form onSubmit={onSubmit} className="mt-6 grid gap-4">
          {login.isError ? <Alert>{errorMessage(login.error)}</Alert> : null}

          <Field label="Email">
            <Input
              type="email"
              name="email"
              autoComplete="email"
              required
              maxLength={320}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </Field>

          <Field label="Password">
            <Input
              type="password"
              name="password"
              autoComplete="current-password"
              required
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••••"
            />
          </Field>

          <Button type="submit" disabled={login.isPending}>
            {login.isPending ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <p className="mt-6 text-sm text-muted">
          No account yet?{" "}
          <Link href="/register" className="font-semibold text-accent hover:underline">
            Create one
          </Link>
        </p>
      </Card>
    </div>
  );
}
