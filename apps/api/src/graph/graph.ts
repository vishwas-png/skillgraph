// graph.ts — the interface the rest of the app uses for the skill graph. The real implementation
// is Neo4jGraph; tests use in-memory fakes, including one that is always "down".
import type { RelatedHit } from "../scoring/computeMatchScore.js";

export interface GraphSkill {
  name: string;
  level?: string | null;
  years?: number | null;
  required?: boolean;
}

export interface GraphClient {
  relatedForMissing(have: string[], missing: string[]): Promise<RelatedHit[]>;
  upsertCandidate(resumeId: string, skills: GraphSkill[]): Promise<void>;
  deleteCandidate(resumeId: string): Promise<void>;
  upsertJob(jobId: string, skills: GraphSkill[]): Promise<void>;
  deleteJob(jobId: string): Promise<void>;
  topJobsForResume(
    resumeId: string,
    jobIds: string[],
    limit: number,
  ): Promise<{ jobId: string; shared: number }[]>;
  close(): Promise<void>;
}
