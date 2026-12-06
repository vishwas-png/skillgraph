// format_token.test.ts — pure display helpers and the token store/expiry check.
import { describe, expect, it } from "vitest";
import { formatDate, matchLabel, percent, scoreTone } from "@/lib/format";
import { createTokenStore, isExpired, tokenExpiry } from "@/lib/token";

describe("format", () => {
  it("rounds scores to whole percents", () => {
    expect(percent(0.9444)).toBe("94%");
    expect(percent(0)).toBe("0%");
    expect(percent(1)).toBe("100%");
  });
  it("bands scores at 0.75 and 0.5", () => {
    expect([0.75, 0.7499, 0.5, 0.4999].map(scoreTone)).toEqual(["high", "medium", "medium", "low"]);
  });
  it("labels each breakdown row", () => {
    const base = { skill: "react", required: true, weight: 2 };
    expect(matchLabel({ ...base, match: "exact", credit: 1, via: null })).toBe("You have it");
    expect(matchLabel({ ...base, match: "related", credit: 0.5, via: "vue" })).toBe(
      "Related: you know vue (50% credit)",
    );
    expect(matchLabel({ ...base, match: "missing", credit: 0, via: null })).toBe("Missing");
  });
  it("formats dates", () => {
    expect(formatDate("2026-12-06T10:00:00Z", "en-IN")).toMatch(/2026/);
  });
});

// A JWT is header.payload.signature (base64url). Only the payload matters here.
const jwt = (payload: object) =>
  `x.${Buffer.from(JSON.stringify(payload)).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.sig`;

describe("token", () => {
  it("reads exp from the JWT payload", () => {
    expect(tokenExpiry(jwt({ sub: "u", exp: 2_000_000_000 }))).toBe(2_000_000_000);
    expect(tokenExpiry("not-a-jwt")).toBeNull();
    expect(tokenExpiry("a.%%%.c")).toBeNull();
  });
  it("treats expired, unreadable or exp-less tokens as expired", () => {
    expect(isExpired(jwt({ exp: 100 }), 200)).toBe(true);
    expect(isExpired(jwt({ exp: 300 }), 200)).toBe(false);
    expect(isExpired(jwt({ sub: "u" }), 200)).toBe(true);
  });
  it("stores, reads and clears the token (and is a no-op without storage)", () => {
    const map = new Map<string, string>();
    const store = createTokenStore({
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    });
    store.set("t1");
    expect(store.get()).toBe("t1");
    store.clear();
    expect(store.get()).toBeNull();
    const none = createTokenStore(null);
    none.set("x");
    expect(none.get()).toBeNull();
  });
});
