// search.ts — the interface the app uses for Elasticsearch. The real one is EsSearch; tests use
// FakeSearch. Each search returns two ranked id lists (keyword, vector) that the caller fuses
// with rrf(): keeping fusion in our code makes it testable and independent of ES licences.

export interface JobDoc {
  jobId: string;
  userId: string;
  title: string;
  description: string;
  skills: string[];
  vector: number[] | null; // null = embedding failed; the doc is still keyword-searchable
}

export interface KnowledgeDoc {
  id: string;
  skill: string;
  title: string;
  text: string;
  vector: number[] | null;
}

export interface RankedLists {
  keyword: string[];
  vector: string[];
}

export interface SearchClient {
  ensureIndices(): Promise<void>;
  indexJob(doc: JobDoc): Promise<void>;
  deleteJob(jobId: string): Promise<void>;
  indexKnowledge(docs: KnowledgeDoc[]): Promise<void>;
  /** Jobs of `userId` similar to the text/vector, excluding `excludeId`. */
  similarJobs(q: {
    userId: string;
    text: string;
    vector: number[] | null;
    excludeId: string;
    size: number;
  }): Promise<RankedLists>;
  /** Knowledge entries for the question; entries for the gap skills get a boost. */
  knowledge(q: {
    text: string;
    vector: number[] | null;
    skills: string[];
    size: number;
  }): Promise<RankedLists>;
}
