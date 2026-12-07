// types.ts — response shapes of the Express API (docs/api.md). Kept by hand; the API is small.
export interface User {
  id: string;
  email: string;
  createdAt: string;
}
export interface AuthResponse {
  user: User;
  token: string;
}
export interface Page<T> {
  items: T[];
  limit: number;
  offset: number;
}
export interface ResumeSkill {
  name: string;
  level: string | null;
  years: number | null;
}
export interface ResumeSummary {
  id: string;
  title: string;
  source: "pdf" | "text";
  createdAt: string;
  skillCount: number;
}
export interface Resume extends Omit<ResumeSummary, "skillCount"> {
  skills: ResumeSkill[];
}
export interface JobSummary {
  id: string;
  title: string;
  company: string | null;
  createdAt: string;
  skillCount: number;
}
export interface Job extends Omit<JobSummary, "skillCount"> {
  skills: { name: string; required: boolean }[];
}
export interface BreakdownItem {
  skill: string;
  required: boolean;
  weight: number;
  match: "exact" | "related" | "missing";
  credit: number;
  via: string | null;
}
export interface Match {
  id: string;
  resumeId: string;
  jobId: string;
  createdAt: string;
  score: number;
  breakdown: BreakdownItem[];
  missing: string[];
  relatedYouHave: { missing: string; via: string; credit: number }[];
  explanation: string | null;
  graphAvailable: boolean;
}
export interface MatchSummary {
  id: string;
  resumeId: string;
  resumeTitle: string;
  jobId: string;
  jobTitle: string;
  score: number;
  createdAt: string;
}
export interface TopJobs {
  items: { jobId: string; title: string; score: number }[];
  graphAvailable: boolean;
}

/** GET /jobs/:id/similar (Stage 6). mode "postgres" = Elasticsearch was off/down. */
export interface SimilarJobs {
  items: { jobId: string; title: string; company: string | null }[];
  mode: "hybrid" | "postgres";
}
/** POST /matches/:id/advice (Stage 6). Citations are notes the answer used. */
export interface Advice {
  answer: string;
  citations: { id: string; skill: string; title: string }[];
  retrieval: "hybrid" | "skills";
}
