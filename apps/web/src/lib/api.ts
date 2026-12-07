// api.ts — the ONE place the frontend talks to the API: base URL, Bearer token, JSON, and turning
// the API's error shape {error: {code, message, details}} into an ApiError that pages can show.
import type {
  Advice,
  AuthResponse,
  Job,
  JobSummary,
  Match,
  MatchSummary,
  Page,
  Resume,
  SimilarJobs,
  ResumeSummary,
  TopJobs,
} from "./types";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Friendlier text for codes a user can act on; otherwise the API's own message. */
export function errorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return "Something went wrong. Please try again.";
  switch (err.code) {
    case "NETWORK_ERROR":
      return "Can't reach the server. Is the API running?";
    case "ML_TIMEOUT":
    case "ML_UNAVAILABLE":
    case "EXTRACTION_FAILED":
      return "Skill extraction is unavailable right now. Nothing was saved; please try again.";
    case "PAYLOAD_TOO_LARGE":
      return "That file is too big (max 2 MB).";
    default:
      return err.message;
  }
}

export interface ClientOptions {
  getToken: () => string | null;
  onUnauthorized: () => void; // e.g. clear the token and go to /login
  fetchImpl?: typeof fetch; // injectable for tests
  baseUrl?: string;
}

export function createApiClient({
  getToken,
  onUnauthorized,
  fetchImpl = fetch,
  baseUrl = API_URL,
}: ClientOptions) {
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    // FormData sets its own multipart Content-Type (with the boundary); JSON needs ours.
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;
    if (body !== undefined && !isForm) headers["Content-Type"] = "application/json";

    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, "NETWORK_ERROR", "Network error");
    }

    if (res.status === 204) return undefined as T;
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const e = (json as { error?: { code?: string; message?: string; details?: unknown } } | null)
        ?.error;
      // A 401 on a logged-in request means the token expired or is invalid: log out.
      // Not for /auth/*: there a 401 just means "wrong email or password".
      if (res.status === 401 && token && !path.startsWith("/auth/")) onUnauthorized();
      throw new ApiError(
        res.status,
        e?.code ?? "HTTP_ERROR",
        e?.message ?? `Request failed (${res.status})`,
        e?.details,
      );
    }
    return json as T;
  }

  return {
    register: (email: string, password: string) =>
      request<AuthResponse>("POST", "/auth/register", { email, password }),
    login: (email: string, password: string) =>
      request<AuthResponse>("POST", "/auth/login", { email, password }),
    listResumes: () => request<Page<ResumeSummary>>("GET", "/resumes?limit=50"),
    createResumeFromText: (title: string, text: string) =>
      request<Resume>("POST", "/resumes", { title, text }),
    createResumeFromFile: (title: string, file: File) => {
      const form = new FormData();
      form.append("title", title);
      form.append("file", file);
      return request<Resume>("POST", "/resumes", form);
    },
    deleteResume: (id: string) => request<void>("DELETE", `/resumes/${id}`),
    topJobs: (resumeId: string) => request<TopJobs>("GET", `/resumes/${resumeId}/top-jobs?limit=5`),
    listJobs: () => request<Page<JobSummary>>("GET", "/jobs?limit=50"),
    createJob: (title: string, description: string, company?: string) =>
      request<Job>("POST", "/jobs", { title, description, ...(company ? { company } : {}) }),
    deleteJob: (id: string) => request<void>("DELETE", `/jobs/${id}`),
    createMatch: (resumeId: string, jobId: string) =>
      request<Match>("POST", "/matches", { resumeId, jobId }),
    getMatch: (id: string) => request<Match>("GET", `/matches/${id}`),
    listMatches: () => request<Page<MatchSummary>>("GET", "/matches?limit=50"),
    similarJobs: (jobId: string) => request<SimilarJobs>("GET", `/jobs/${jobId}/similar?limit=5`),
    askAdvice: (matchId: string, question: string) =>
      request<Advice>("POST", `/matches/${matchId}/advice`, { question }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
