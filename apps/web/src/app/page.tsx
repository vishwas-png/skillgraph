"use client";
// page.tsx — "/" just sends you to the right place: dashboard if logged in, else login.
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Loading } from "@/components/States";
import { useAuth } from "@/lib/auth";

export default function Home() {
  const { token, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready) router.replace(token ? "/dashboard" : "/login");
  }, [ready, token, router]);
  return <Loading />;
}
