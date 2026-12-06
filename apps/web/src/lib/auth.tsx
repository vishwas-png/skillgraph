"use client";
// auth.tsx — who is logged in. Holds the token in React state (mirrored to localStorage, see
// token.ts) so every component re-renders on login/logout. `ready` is false until we've read
// localStorage on the client: rendering "logged out" before that would flash the login page.
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createApiClient, type ApiClient } from "./api";
import { browserTokenStore, isExpired } from "./token";

interface AuthState {
  token: string | null;
  ready: boolean;
  login: (token: string) => void;
  logout: () => void;
  api: ApiClient;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const saved = browserTokenStore.get();
    if (saved && isExpired(saved)) browserTokenStore.clear();
    // Reading localStorage must happen after mount (it doesn't exist during server rendering).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken(saved && !isExpired(saved) ? saved : null);
    setReady(true);
  }, []);

  const login = useCallback((t: string) => {
    browserTokenStore.set(t);
    setToken(t);
  }, []);
  const logout = useCallback(() => {
    browserTokenStore.clear();
    setToken(null);
  }, []);

  // The client reads the token at request time, so it always uses the current one.
  const api = useMemo(
    () => createApiClient({ getToken: () => browserTokenStore.get(), onUnauthorized: logout }),
    [logout],
  );

  const value = useMemo(
    () => ({ token, ready, login, logout, api }),
    [token, ready, login, logout, api],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** Wrap a page that needs a login. Redirects to /login once we know there's no token. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { token, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready && !token) router.replace("/login");
  }, [ready, token, router]);
  if (!ready || !token)
    return (
      <p className="p-8 text-slate-500" role="status">
        Loading…
      </p>
    );
  return <>{children}</>;
}
