"use client";
// /matches/[id] — one match result: score, explanation, what's missing, related skills you have,
// the full breakdown (biggest gaps first, as the API sorts it), similar jobs and the advice chat.
import Link from "next/link";
import { useParams } from "next/navigation";
import { AdviceChat } from "@/components/AdviceChat";
import { ScoreBadge } from "@/components/ScoreBadge";
import { SimilarJobs } from "@/components/SimilarJobs";
import { Empty, ErrorBox, Loading } from "@/components/States";
import { RequireAuth } from "@/lib/auth";
import { formatDate, matchLabel, percent } from "@/lib/format";
import { useMatch } from "@/lib/queries";

export default function MatchPage() {
  return (
    <RequireAuth>
      <MatchResult />
    </RequireAuth>
  );
}

function MatchResult() {
  const { id } = useParams<{ id: string }>();
  const match = useMatch(id);
  if (match.isPending) return <Loading label="Loading match…" />;
  if (match.isError) return <ErrorBox error={match.error} onRetry={() => match.refetch()} />;
  const m = match.data;

  return (
    <article className="space-y-6">
      <header className="flex flex-wrap items-center gap-4">
        <ScoreBadge score={m.score} large />
        <div>
          <h1 className="text-2xl font-semibold">Match result</h1>
          <p className="text-sm text-slate-500">{formatDate(m.createdAt)}</p>
        </div>
      </header>

      {!m.graphAvailable && (
        <p role="note" className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          The skill graph was offline, so only exact matches were counted. Related skills may raise
          this score.
        </p>
      )}

      <section aria-labelledby="why" className="rounded-lg bg-white p-5 shadow-sm">
        <h2 id="why" className="mb-2 font-semibold">
          Why this score
        </h2>
        {m.explanation ? (
          <p>{m.explanation}</p>
        ) : (
          <p className="text-slate-500">
            No explanation available (the explanation service didn&apos;t answer). The score is
            unaffected.
          </p>
        )}
        <p className="mt-2 text-xs text-slate-500">
          The score is calculated by a fixed formula; the AI only explains it.
        </p>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section aria-labelledby="missing" className="rounded-lg bg-white p-5 shadow-sm">
          <h2 id="missing" className="mb-2 font-semibold">
            Missing skills
          </h2>
          {m.missing.length === 0 ? (
            <Empty>Nothing missing.</Empty>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {m.missing.map((s) => (
                <li key={s} className="rounded bg-rose-50 px-2 py-1 text-sm text-rose-800">
                  {s}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="related" className="rounded-lg bg-white p-5 shadow-sm">
          <h2 id="related" className="mb-2 font-semibold">
            Related skills you already have
          </h2>
          {m.relatedYouHave.length === 0 ? (
            <Empty>None.</Empty>
          ) : (
            <ul className="space-y-1 text-sm">
              {m.relatedYouHave.map((r) => (
                <li key={r.missing}>
                  <strong>{r.via}</strong> counts toward <strong>{r.missing}</strong> (
                  {percent(r.credit)} credit)
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section
        aria-labelledby="breakdown"
        className="overflow-x-auto rounded-lg bg-white p-5 shadow-sm"
      >
        <h2 id="breakdown" className="mb-2 font-semibold">
          Breakdown
        </h2>
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Each job skill, its weight and the credit you got</caption>
          <thead>
            <tr className="border-b border-slate-200">
              <th scope="col" className="py-2">
                Skill
              </th>
              <th scope="col">Type</th>
              <th scope="col">Weight</th>
              <th scope="col">Credit</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {m.breakdown.map((b) => (
              <tr key={b.skill} className="border-b border-slate-100">
                <td className="py-2 font-medium">{b.skill}</td>
                <td>{b.required ? "Required" : "Nice to have"}</td>
                <td>{b.weight}</td>
                <td>{percent(b.credit)}</td>
                <td>{matchLabel(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <AdviceChat matchId={m.id} hasGaps={m.breakdown.some((b) => b.match !== "exact")} />
      <SimilarJobs jobId={m.jobId} />

      <Link href="/dashboard" className="text-indigo-700 underline">
        ← Back to dashboard
      </Link>
    </article>
  );
}
