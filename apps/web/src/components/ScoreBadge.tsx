// ScoreBadge.tsx — the score as a coloured percentage. The colour is never the only signal:
// the number is always shown, and aria-label reads it out in words.
import { percent, scoreTone } from "@/lib/format";

const TONE = {
  high: "bg-emerald-100 text-emerald-800 border-emerald-300",
  medium: "bg-amber-100 text-amber-800 border-amber-300",
  low: "bg-rose-100 text-rose-800 border-rose-300",
};

export function ScoreBadge({ score, large = false }: { score: number; large?: boolean }) {
  return (
    <span
      aria-label={`Match score ${percent(score)}`}
      className={`inline-block rounded-md border font-semibold ${TONE[scoreTone(score)]} ${large ? "px-4 py-2 text-4xl" : "px-2 py-0.5 text-sm"}`}
    >
      {percent(score)}
    </span>
  );
}
