"use client";
// providers.tsx — client-side providers for the whole app: TanStack Query + auth.
// The QueryClient is created once per browser tab (useState), not per render.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { AuthProvider } from "@/lib/auth";

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000, // lists are fresh for 30 s; mutations invalidate them sooner
            // Retrying a 4xx (404, 401, 400) can't help; retry network/5xx errors once.
            retry: (count, err) =>
              count < 1 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}
