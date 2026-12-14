"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { useRegister } from "@/lib/session";

export default function RegisterPage() {
  const router = useRouter();
  const register = useRegister();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const result = await register.mutateAsync({
        name: name.trim(),
        email: email.trim(),
        password,
      });

      // Local dev returns the verification token so the flow can be tested
      // without an email provider; production shows the "check your inbox" state.
      if (result.debugVerificationToken) {
        router.push(`/verify-email/${result.debugVerificationToken}`);
        return;
      }
      router.push("/login?registered=1");
    } catch {
      // Rendered from `register.error` below.
    }
  }

  return (
    <div className="w-full max-w-md">
      <Card>
        <p className="text-xs font-semibold tracking-[0.12em] text-accent uppercase">
          Pattern-first practice
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Create your account</h1>

        <form onSubmit={onSubmit} className="mt-6 grid gap-4">
          {register.isError ? <Alert>{errorMessage(register.error)}</Alert> : null}

          <Field label="Name">
            <Input
              name="name"
              autoComplete="name"
              required
              minLength={1}
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ada Lovelace"
            />
          </Field>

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

          <Field
            label="Password"
            hint="At least 10 characters. Longer passphrases beat complicated ones."
          >
            <Input
              type="password"
              name="password"
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••••"
            />
          </Field>

          <Button type="submit" disabled={register.isPending}>
            {register.isPending ? "Creating account…" : "Create account"}
          </Button>
        </form>

        <p className="mt-6 text-sm text-muted">
          Already registered?{" "}
          <Link href="/login" className="font-semibold text-accent hover:underline">
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}
