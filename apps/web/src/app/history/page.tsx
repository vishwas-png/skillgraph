"use client";
// /history — every past match, newest first (the API's order). Each row links to its result.
import Link from "next/link";
import { ScoreBadge } from "@/components/ScoreBadge";
import { Empty, ErrorBox, Loading } from "@/components/States";
import { RequireAuth } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { useMatches } from "@/lib/queries";

export default function HistoryPage() {
  return (
    <RequireAuth>
      <h1 className="mb-6 text-2xl font-semibold">Match history</h1>
      <HistoryList />
    </RequireAuth>
  );
}

function HistoryList() {
  const matches = useMatches();
  if (matches.isPending) return <Loading />;
  if (matches.isError) return <ErrorBox error={matches.error} onRetry={() => matches.refetch()} />;
  if (matches.data.items.length === 0)
    return (
      <Empty>
        No matches yet.{" "}
        <Link href="/dashboard" className="text-indigo-700 underline">
          Create one
        </Link>
        .
      </Empty>
    );
  return (
    <ul className="divide-y divide-slate-200 rounded-lg bg-white shadow-sm">
      {matches.data.items.map((m) => (
        <li key={m.id}>
          <Link href={`/matches/${m.id}`} className="flex items-center gap-4 p-4 hover:bg-slate-50">
            <ScoreBadge score={m.score} />
            <span className="flex-1">
              <span className="font-medium">{m.resumeTitle}</span> → {m.jobTitle}
            </span>
            <time dateTime={m.createdAt} className="text-sm text-slate-500">
              {formatDate(m.createdAt)}
            </time>
          </Link>
        </li>
      ))}
    </ul>
  );
}
