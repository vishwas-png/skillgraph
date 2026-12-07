"use client";
// SimilarJobs.tsx — your other jobs most like this one (Stage 6 hybrid search). Linking each one
// to the dashboard keeps it simple: the user can match the same resume against it there.
import { Empty, ErrorBox, Loading } from "./States";
import { useSimilarJobs } from "@/lib/queries";

export function SimilarJobs({ jobId }: { jobId: string }) {
  const similar = useSimilarJobs(jobId);
  return (
    <section aria-labelledby="similar" className="rounded-lg bg-white p-5 shadow-sm">
      <h2 id="similar" className="mb-2 font-semibold">
        Similar jobs you saved
      </h2>
      {similar.isPending ? (
        <Loading label="Finding similar jobs…" />
      ) : similar.isError ? (
        <ErrorBox error={similar.error} onRetry={() => similar.refetch()} />
      ) : similar.data.items.length === 0 ? (
        <Empty>No similar jobs yet. Add more jobs on the dashboard.</Empty>
      ) : (
        <>
          <ul className="space-y-1">
            {similar.data.items.map((j) => (
              <li key={j.jobId}>
                {j.title}
                {j.company && <span className="text-slate-500"> · {j.company}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">
            {similar.data.mode === "hybrid"
              ? "Ranked by keyword + meaning (hybrid search)."
              : "Search is offline: ranked by shared skills."}
          </p>
        </>
      )}
    </section>
  );
}
