// token.ts — where the JWT lives in the browser: localStorage (LEARNING.md → Stage 4 → Decisions).
// Trade-off: any script running on the page (XSS) can read it; an httpOnly cookie can't be read
// by JS but brings CSRF and cross-origin cookie setup. We keep the token short-lived (1h) and
// render all user text through React (escaped) to keep XSS risk low.
// `storage` is injectable so tests run without a browser.

const KEY = "skillgraph.token";

export interface TokenStore {
  get(): string | null;
  set(token: string): void;
  clear(): void;
}

export function createTokenStore(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null,
): TokenStore {
  return {
    get: () => storage?.getItem(KEY) ?? null,
    set: (token) => storage?.setItem(KEY, token),
    clear: () => storage?.removeItem(KEY),
  };
}

/** Seconds since epoch when the token expires, or null if it can't be read. Not a security check:
 *  the API verifies the signature. This only lets the UI log out before a request fails. */
export function tokenExpiry(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as {
      exp?: unknown;
    };
    return typeof json.exp === "number" ? json.exp : null;
  } catch {
    return null;
  }
}

export function isExpired(token: string, nowSeconds = Date.now() / 1000): boolean {
  const exp = tokenExpiry(token);
  return exp === null || exp <= nowSeconds;
}

/** The browser's store; during server rendering there is no localStorage, so it's a no-op. */
export const browserTokenStore = createTokenStore(
  typeof window === "undefined" ? null : window.localStorage,
);
