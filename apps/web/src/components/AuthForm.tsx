"use client";
// AuthForm.tsx — shared by /login and /register: same fields, different API call and wording.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { BUTTON, Field } from "./Field";
import { ErrorBox } from "./States";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { api, login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const submit = useMutation({
    mutationFn: () =>
      mode === "login" ? api.login(email, password) : api.register(email, password),
    onSuccess: ({ token }) => {
      login(token);
      router.push("/dashboard");
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit.mutate();
  };
  // zod field errors from the API: { details: [{ path, message }] }
  const details =
    submit.error instanceof ApiError && Array.isArray(submit.error.details)
      ? submit.error.details
      : [];

  return (
    <div className="mx-auto max-w-sm rounded-lg bg-white p-6 shadow-sm">
      <h1 className="mb-4 text-2xl font-semibold">
        {mode === "login" ? "Log in" : "Create an account"}
      </h1>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field
          label={mode === "register" ? "Password (8–72 characters)" : "Password"}
          type="password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          required
          minLength={8}
          maxLength={72}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {submit.isError && <ErrorBox error={submit.error} />}
        {details.length > 0 && (
          <ul className="list-inside list-disc text-sm text-red-700">
            {details.map((d: { path?: string; message?: string }, i: number) => (
              <li key={i}>{`${d.path ?? ""}: ${d.message ?? ""}`}</li>
            ))}
          </ul>
        )}
        <button type="submit" className={`${BUTTON} w-full`} disabled={submit.isPending}>
          {submit.isPending ? "Please wait…" : mode === "login" ? "Log in" : "Register"}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        {mode === "login" ? (
          <>
            No account?{" "}
            <Link href="/register" className="text-indigo-700 underline">
              Register
            </Link>
          </>
        ) : (
          <>
            Have an account?{" "}
            <Link href="/login" className="text-indigo-700 underline">
              Log in
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
