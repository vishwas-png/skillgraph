// computeMatchScore.ts — THE match score. A pure function: same input → same output, no I/O.
// The LLM never computes this (docs/decisions/004-score-in-code.md); it only explains the result.
//
//   credit(skill) = 1.0                       if the candidate has it (exact)
//                 = min(best related weight, 0.7)   if a related skill they have reaches it
//                 = 0                         otherwise
//   weight(skill) = 2 if required, 1 if nice-to-have
//   score         = Σ weight × credit / Σ weight        (0 for a job with no skills)

export const REQUIRED_WEIGHT = 2;
export const NICE_TO_HAVE_WEIGHT = 1;
/** Related experience is worth something, never as much as the real thing. */
export const RELATED_CREDIT_CAP = 0.7;

export interface JobSkillInput {
  name: string;
  required: boolean;
}

/** From the graph: "the candidate's skill `via` is related to the missing skill, with this weight". */
export interface RelatedHit {
  missing: string;
  via: string;
  weight: number;
}

export interface BreakdownItem {
  skill: string;
  required: boolean;
  weight: number;
  match: "exact" | "related" | "missing";
  credit: number;
  via: string | null;
}

export interface MatchScore {
  score: number; // 0..1, 4 decimals (fits match_results.score numeric(5,4))
  breakdown: BreakdownItem[]; // biggest gap first
  missing: string[]; // job skills with no credit at all
  relatedYouHave: { missing: string; via: string; credit: number }[];
}

/** Bad weights (NaN, negative, > 1, Infinity) can't push credit outside 0..1. */
function clampWeight(w: number): number {
  if (!Number.isFinite(w) || w <= 0) return 0;
  return Math.min(w, 1);
}

const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

export function computeMatchScore(
  jobSkills: JobSkillInput[],
  candidateSkills: string[],
  relatedHits: RelatedHit[],
): MatchScore {
  // 1. Dedupe job skills; if a skill is listed twice, "required" wins.
  const job = new Map<string, boolean>();
  for (const s of jobSkills) job.set(s.name, (job.get(s.name) ?? false) || s.required);

  const have = new Set(candidateSkills);

  // 2. Best usable related hit per missing skill. A hit only counts if the candidate really
  //    has the `via` skill: the graph is a hint, Postgres is the truth.
  const bestHit = new Map<string, { via: string; credit: number }>();
  for (const h of relatedHits) {
    if (!have.has(h.via) || h.via === h.missing) continue;
    const credit = Math.min(clampWeight(h.weight), RELATED_CREDIT_CAP);
    const prev = bestHit.get(h.missing);
    // Tie on credit → alphabetical `via`, so the result never depends on input order.
    if (!prev || credit > prev.credit || (credit === prev.credit && h.via < prev.via)) {
      bestHit.set(h.missing, { via: h.via, credit });
    }
  }

  // 3. Credit per job skill.
  const breakdown: BreakdownItem[] = [...job].map(([skill, required]) => {
    const weight = required ? REQUIRED_WEIGHT : NICE_TO_HAVE_WEIGHT;
    if (have.has(skill)) return { skill, required, weight, match: "exact", credit: 1, via: null };
    const hit = bestHit.get(skill);
    if (hit && hit.credit > 0) {
      return {
        skill,
        required,
        weight,
        match: "related",
        credit: round4(hit.credit),
        via: hit.via,
      };
    }
    return { skill, required, weight, match: "missing", credit: 0, via: null };
  });

  // 4. Weighted average. An empty job scores 0 (not NaN from 0/0).
  const totalWeight = breakdown.reduce((sum, b) => sum + b.weight, 0);
  const earned = breakdown.reduce((sum, b) => sum + b.weight * b.credit, 0);
  const score = totalWeight === 0 ? 0 : round4(earned / totalWeight);

  // 5. Biggest gap first (weight × missing credit), then by name so ties are stable.
  const gap = (b: BreakdownItem) => b.weight * (1 - b.credit);
  breakdown.sort((a, b) => gap(b) - gap(a) || a.skill.localeCompare(b.skill));

  return {
    score,
    breakdown,
    missing: breakdown.filter((b) => b.match === "missing").map((b) => b.skill),
    relatedYouHave: breakdown
      .filter((b) => b.match === "related")
      .map((b) => ({ missing: b.skill, via: b.via!, credit: b.credit })),
  };
}
