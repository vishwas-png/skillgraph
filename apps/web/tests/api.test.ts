// api.test.ts — the API client with a fake fetch: auth header, JSON vs FormData, the error shape,
// logout on 401 (but not on the login form), network failures, and user-facing messages.
import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient, errorMessage } from "@/lib/api";

function fakeFetch(status: number, body: unknown) {
  // The typed parameters let tests read mock.calls[i] as [url, init].
  return vi.fn(async (...call: [url: string, init?: RequestInit]) => {
    void call;
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
}
const client = (
  fetchImpl: ReturnType<typeof fakeFetch>,
  token: string | null = "tok",
  onUnauthorized = vi.fn(),
) =>
  createApiClient({
    getToken: () => token,
    onUnauthorized,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    baseUrl: "http://api",
  });

describe("createApiClient", () => {
  it("sends the Bearer token and a JSON body", async () => {
    const f = fakeFetch(201, { id: "m1" });
    await client(f).createMatch("r1", "j1");
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("http://api/matches");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init?.body as string)).toEqual({ resumeId: "r1", jobId: "j1" });
  });

  it("Stage 6: asks advice for a match and requests similar jobs with a limit", async () => {
    const f = fakeFetch(200, { answer: "a", citations: [], retrieval: "skills" });
    await client(f).askAdvice("m1", "What first?");
    await client(f).similarJobs("j1");
    expect(f.mock.calls[0]![0]).toBe("http://api/matches/m1/advice");
    expect(JSON.parse(f.mock.calls[0]![1]?.body as string)).toEqual({ question: "What first?" });
    expect(f.mock.calls[1]![0]).toBe("http://api/jobs/j1/similar?limit=5");
    expect(f.mock.calls[1]![1]?.method).toBe("GET");
  });

  it("sends uploads as FormData and lets the browser set the multipart Content-Type", async () => {
    const f = fakeFetch(201, { id: "r1", skills: [] });
    await client(f).createResumeFromFile(
      "CV",
      new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" }),
    );
    const init = f.mock.calls[0]![1]!;
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    expect((init.body as FormData).get("title")).toBe("CV");
  });

  it("omits Authorization when logged out", async () => {
    const f = fakeFetch(200, { token: "t", user: {} });
    await client(f, null).login("a@b.co", "pw");
    expect((f.mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("turns the API error shape into an ApiError", async () => {
    const f = fakeFetch(404, { error: { code: "NOT_FOUND", message: "Match not found" } });
    const err = await client(f)
      .getMatch("x")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 404, code: "NOT_FOUND", message: "Match not found" });
  });

  it("logs out on a 401 from a logged-in request, but not on a failed login", async () => {
    const expired = fakeFetch(401, { error: { code: "UNAUTHORIZED", message: "Token expired" } });
    const onUnauthorized = vi.fn();
    await client(expired, "tok", onUnauthorized)
      .listMatches()
      .catch(() => {});
    expect(onUnauthorized).toHaveBeenCalledOnce();

    const wrongPassword = fakeFetch(401, {
      error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" },
    });
    const onUnauthorized2 = vi.fn();
    await client(wrongPassword, "old", onUnauthorized2)
      .login("a@b.co", "bad")
      .catch(() => {});
    expect(onUnauthorized2).not.toHaveBeenCalled();
  });

  it("handles 204 No Content and network failures", async () => {
    await expect(client(fakeFetch(204, null)).deleteResume("r1")).resolves.toBeUndefined();
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(client(down as never).listJobs()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      status: 0,
    });
  });
});

describe("errorMessage", () => {
  it("explains actionable errors in plain words and falls back to the API message", () => {
    expect(errorMessage(new ApiError(0, "NETWORK_ERROR", "x"))).toMatch(/Can't reach the server/);
    expect(errorMessage(new ApiError(504, "ML_TIMEOUT", "x"))).toMatch(/Nothing was saved/);
    expect(errorMessage(new ApiError(409, "EMAIL_TAKEN", "Email already registered"))).toBe(
      "Email already registered",
    );
    expect(errorMessage(new Error("boom"))).toMatch(/Something went wrong/);
  });
});
