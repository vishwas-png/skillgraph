// format.ts — small pure display helpers (unit-tested in tests/format.test.ts).
import type { BreakdownItem } from "./types";

/** 0.9444 → "94%". Rounds like the API's explanation does, so the numbers on screen agree. */
export function percent(score: number): string {
  return `${Math.round(score * 100)}%`;
}

export type Tone = "high" | "medium" | "low";
/** Colour band for a score. Thresholds are a UI choice, not part of the scoring formula. */
export function scoreTone(score: number): Tone {
  if (score >= 0.75) return "high";
  if (score >= 0.5) return "medium";
  return "low";
}

export function matchLabel(item: BreakdownItem): string {
  if (item.match === "exact") return "You have it";
  if (item.match === "related")
    return `Related: you know ${item.via} (${percent(item.credit)} credit)`;
  return "Missing";
}

export function formatDate(iso: string, locale = "en-IN"): string {
  return new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}
