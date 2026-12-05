// jwt.test.ts — signToken/verifyToken: valid, expired, tampered, wrong algorithm, alg=none.
import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { signToken, verifyToken } from "../../src/auth/jwt.js";
import { AppError } from "../../src/errors.js";

const cfg = { secret: "unit-test-secret-at-least-32-characters!!", expiresIn: "1h" };
const USER = "3f1c2b9e-1111-4222-8333-944455556666";

function expect401(fn: () => unknown, message: string) {
  try {
    fn();
    expect.unreachable("should have thrown");
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(401);
    expect((err as AppError).message).toBe(message);
  }
}

describe("jwt", () => {
  it("round-trips the user id in `sub`", () => {
    expect(verifyToken(signToken(USER, cfg), cfg)).toBe(USER);
  });

  it("says 'Token expired' for an expired token", () => {
    const expired = jwt.sign({ sub: USER, exp: Math.floor(Date.now() / 1000) - 10 }, cfg.secret);
    expect401(() => verifyToken(expired, cfg), "Token expired");
  });

  it("rejects a token signed with another secret", () => {
    const forged = signToken(USER, { ...cfg, secret: "a-different-secret-that-is-32-chars-long" });
    expect401(() => verifyToken(forged, cfg), "Invalid token");
  });

  it("rejects a tampered payload", () => {
    const [h, , s] = signToken(USER, cfg).split(".");
    const evilPayload = Buffer.from(JSON.stringify({ sub: "someone-else" })).toString("base64url");
    expect401(() => verifyToken(`${h}.${evilPayload}.${s}`, cfg), "Invalid token");
  });

  it("rejects alg=none (unsigned) tokens", () => {
    const unsigned = jwt.sign({ sub: USER }, "", { algorithm: "none" });
    expect401(() => verifyToken(unsigned, cfg), "Invalid token");
  });

  it("rejects HS512 even with the right secret, because the algorithm is pinned", () => {
    const other = jwt.sign({ sub: USER }, cfg.secret, { algorithm: "HS512" });
    expect401(() => verifyToken(other, cfg), "Invalid token");
  });

  it("rejects garbage", () => {
    expect401(() => verifyToken("not.a.jwt", cfg), "Invalid token");
  });
});
