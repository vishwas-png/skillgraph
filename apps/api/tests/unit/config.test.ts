// config.test.ts — the app must refuse to start with a missing or weak JWT secret.
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";

describe("loadConfig", () => {
  it("fails fast and names the problem when JWT_SECRET is missing", () => {
    expect(() => loadConfig({ DATABASE_URL: "postgres://x" })).toThrow(/JWT_SECRET/);
  });

  it("rejects a JWT_SECRET shorter than 32 characters", () => {
    expect(() => loadConfig({ DATABASE_URL: "postgres://x", JWT_SECRET: "short" })).toThrow(
      /at least 32/,
    );
  });

  it("applies defaults and coerces numbers", () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x",
      JWT_SECRET: "x".repeat(32),
      API_PORT: "5000",
    });
    expect(cfg.API_PORT).toBe(5000);
    expect(cfg.BCRYPT_ROUNDS).toBe(12);
    expect(cfg.JWT_EXPIRES_IN).toBe("1h");
  });
});
