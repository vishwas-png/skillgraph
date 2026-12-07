"use client";
// queries.ts — every server-data hook and query key in one place. Rule: a mutation invalidates
// exactly the lists whose contents it changes, so the UI never shows stale data and never
// refetches more than it must.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";

export const keys = {
  resumes: ["resumes"] as const,
  jobs: ["jobs"] as const,
  matches: ["matches"] as const,
  match: (id: string) => ["matches", id] as const, // under "matches", so invalidating the list doesn't need this
  topJobs: (resumeId: string) => ["topJobs", resumeId] as const,
  allTopJobs: ["topJobs"] as const,
  similar: (jobId: string) => ["similar", jobId] as const,
  allSimilar: ["similar"] as const,
};

export function useResumes() {
  const { api } = useAuth();
  return useQuery({ queryKey: keys.resumes, queryFn: api.listResumes });
}
export function useJobs() {
  const { api } = useAuth();
  return useQuery({ queryKey: keys.jobs, queryFn: api.listJobs });
}
export function useMatches() {
  const { api } = useAuth();
  return useQuery({ queryKey: keys.matches, queryFn: api.listMatches });
}
export function useMatch(id: string) {
  const { api } = useAuth();
  // A saved match never changes (it's a snapshot), so it never goes stale.
  return useQuery({
    queryKey: keys.match(id),
    queryFn: () => api.getMatch(id),
    staleTime: Infinity,
  });
}
export function useTopJobs(resumeId: string | null) {
  const { api } = useAuth();
  return useQuery({
    queryKey: keys.topJobs(resumeId ?? ""),
    queryFn: () => api.topJobs(resumeId!),
    enabled: !!resumeId,
  });
}

export function useSimilarJobs(jobId: string) {
  const { api } = useAuth();
  return useQuery({ queryKey: keys.similar(jobId), queryFn: () => api.similarJobs(jobId) });
}
/** Advice is a mutation, not a query: each question is a new (paid) LLM call that the user
 *  triggers, and answers are kept in the chat component's state, not in the cache. */
export function useAskAdvice(matchId: string) {
  const { api } = useAuth();
  return useMutation({ mutationFn: (question: string) => api.askAdvice(matchId, question) });
}

export function useCreateResume() {
  const { api } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { title: string; text?: string; file?: File }) =>
      input.file
        ? api.createResumeFromFile(input.title, input.file)
        : api.createResumeFromText(input.title, input.text ?? ""),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.resumes }),
  });
}
export function useCreateJob() {
  const { api } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { title: string; description: string; company?: string }) =>
      api.createJob(input.title, input.description, input.company),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.jobs });
      qc.invalidateQueries({ queryKey: keys.allTopJobs }); // a new job can enter any resume's top list
      qc.invalidateQueries({ queryKey: keys.allSimilar }); // …and any job's similar list
    },
  });
}
export function useDeleteResume() {
  const { api } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.deleteResume,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.resumes });
      qc.invalidateQueries({ queryKey: keys.matches }); // its matches were cascade-deleted
    },
  });
}
export function useDeleteJob() {
  const { api } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.deleteJob,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.jobs });
      qc.invalidateQueries({ queryKey: keys.matches });
      qc.invalidateQueries({ queryKey: keys.allTopJobs });
      qc.invalidateQueries({ queryKey: keys.allSimilar });
    },
  });
}
export function useCreateMatch() {
  const { api } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { resumeId: string; jobId: string }) =>
      api.createMatch(input.resumeId, input.jobId),
    onSuccess: (match) => {
      qc.setQueryData(keys.match(match.id), match); // the result page renders instantly, no refetch
      qc.invalidateQueries({ queryKey: keys.matches, exact: true }); // history list only
    },
  });
}
