"use client";
// Nav.tsx — top bar. Shows app links when logged in, auth links when not.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";

export function Nav() {
  const { token, ready, logout } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <nav aria-label="Main" className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center gap-6 px-4 py-3">
        <Link href="/" className="font-bold text-indigo-700">
          SkillGraph
        </Link>
        {ready && token && (
          <>
            <Link href="/dashboard">Dashboard</Link>
            <Link href="/history">History</Link>
            <button
              type="button"
              className="ml-auto text-slate-600 hover:underline"
              onClick={() => {
                logout();
                qc.clear(); // drop the previous user's cached data
                router.push("/login");
              }}
            >
              Log out
            </button>
          </>
        )}
        {ready && !token && (
          <span className="ml-auto flex gap-4">
            <Link href="/login">Log in</Link>
            <Link href="/register">Register</Link>
          </span>
        )}
      </div>
    </nav>
  );
}
