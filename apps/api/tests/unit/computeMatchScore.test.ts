// computeMatchScore.test.ts — worked examples you can check by hand, edge cases, and properties
// checked on 2,000 random inputs (score always in 0..1; adding a skill never lowers the score).
import { describe, expect, it } from "vitest";
import {
  computeMatchScore,
  RELATED_CREDIT_CAP,
  type JobSkillInput,
  type RelatedHit,
} from "../../src/scoring/computeMatchScore.js";

const req = (name: string): JobSkillInput => ({ name, required: true });
const nice = (name: string): JobSkillInput => ({ name, required: false });

describe("computeMatchScore — worked examples", () => {
  it("scores the example from docs/data-model.md by hand", () => {
    // kubernetes (req, missing) 2×0, javascript (req, related via typescript 0.6) 2×0.6,
    // python (nice, exact) 1×1 → (0 + 1.2 + 1) / 5 = 0.44
    const r = computeMatchScore(
      [req("kubernetes"), req("javascript"), nice("python")],
      ["python", "typescript"],
      [{ missing: "javascript", via: "typescript", weight: 0.6 }],
    );
    expect(r.score).toBe(0.44);
    expect(r.breakdown).toEqual([
      { skill: "kubernetes", required: true, weight: 2, match: "missing", credit: 0, via: null },
      {
        skill: "javascript",
        required: true,
        weight: 2,
        match: "related",
        credit: 0.6,
        via: "typescript",
      },
      { skill: "python", required: false, weight: 1, match: "exact", credit: 1, via: null },
    ]);
    expect(r.missing).toEqual(["kubernetes"]);
    expect(r.relatedYouHave).toEqual([{ missing: "javascript", via: "typescript", credit: 0.6 }]);
  });

  it("gives 1.0 when every job skill is an exact match", () => {
    expect(computeMatchScore([req("go"), nice("sql")], ["go", "sql", "rust"], []).score).toBe(1);
  });

  it("weighs a missing required skill twice as much as a missing nice-to-have", () => {
    const missRequired = computeMatchScore([req("a"), nice("b")], ["b"], []).score; // 1/3
    const missNice = computeMatchScore([req("a"), nice("b")], ["a"], []).score; // 2/3
    expect(missRequired).toBe(0.3333);
    expect(missNice).toBe(0.6667);
  });
});

describe("computeMatchScore — edge cases", () => {
  it("returns 0 (not NaN) for a job with no skills", () => {
    expect(computeMatchScore([], ["python"], [])).toEqual({
      score: 0,
      breakdown: [],
      missing: [],
      relatedYouHave: [],
    });
  });

  it("caps related credit at 0.7, even for a weight-1.0 edge", () => {
    const r = computeMatchScore(
      [req("javascript")],
      ["typescript"],
      [{ missing: "javascript", via: "typescript", weight: 1 }],
    );
    expect(r.breakdown[0]!.credit).toBe(RELATED_CREDIT_CAP);
    expect(r.score).toBe(0.7);
  });

  it("clamps bad weights: >1, negative, NaN and Infinity never break 0..1", () => {
    const hits: RelatedHit[] = [
      { missing: "a", via: "x", weight: 1.5 },
      { missing: "b", via: "x", weight: -3 },
      { missing: "c", via: "x", weight: Number.NaN },
      { missing: "d", via: "x", weight: Number.POSITIVE_INFINITY },
    ];
    const r = computeMatchScore([req("a"), req("b"), req("c"), req("d")], ["x"], hits);
    const credit = Object.fromEntries(r.breakdown.map((b) => [b.skill, b.credit]));
    expect(credit).toEqual({ a: 0.7, b: 0, c: 0, d: 0 });
    expect(r.score).toBe(0.175); // 2×0.7 / 8
  });

  it("dedupes job skills: required wins over nice-to-have", () => {
    const r = computeMatchScore([nice("go"), req("go")], [], []);
    expect(r.breakdown).toHaveLength(1);
    expect(r.breakdown[0]).toMatchObject({ skill: "go", required: true, weight: 2 });
  });

  it("ignores hits whose `via` skill the candidate doesn't actually have", () => {
    const r = computeMatchScore(
      [req("javascript")],
      ["python"],
      [{ missing: "javascript", via: "typescript", weight: 0.8 }],
    );
    expect(r.score).toBe(0);
    expect(r.missing).toEqual(["javascript"]);
  });

  it("uses the best of several hits for one missing skill, deterministically", () => {
    const hits = [
      { missing: "react", via: "vue", weight: 0.5 },
      { missing: "react", via: "next.js", weight: 0.8 },
      { missing: "react", via: "angular", weight: 0.4 },
    ];
    const a = computeMatchScore([req("react")], ["vue", "next.js", "angular"], hits);
    const b = computeMatchScore([req("react")], ["angular", "vue", "next.js"], [...hits].reverse());
    expect(a.breakdown[0]).toMatchObject({ match: "related", via: "next.js", credit: 0.7 });
    expect(b).toEqual(a);
  });

  it("an exact match beats any related hit", () => {
    const r = computeMatchScore(
      [req("react")],
      ["react", "vue"],
      [{ missing: "react", via: "vue", weight: 0.5 }],
    );
    expect(r.breakdown[0]).toMatchObject({ match: "exact", credit: 1 });
  });

  it("sorts the breakdown by biggest gap, then name", () => {
    const r = computeMatchScore(
      [nice("z-nice-missing"), req("b-req-missing"), req("a-req-missing"), req("have")],
      ["have"],
      [],
    );
    expect(r.breakdown.map((b) => b.skill)).toEqual([
      "a-req-missing",
      "b-req-missing",
      "z-nice-missing",
      "have",
    ]);
  });
});

// --- Property tests --------------------------------------------------------------------------
// A tiny seeded PRNG (mulberry32) so failures are reproducible: same seed → same random cases.
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const POOL = ["a", "b", "c", "d", "e", "f", "g", "h"];

function randomCase(rand: () => number) {
  const pick = () => POOL[Math.floor(rand() * POOL.length)]!;
  const jobSkills = Array.from({ length: Math.floor(rand() * 6) }, () => ({
    name: pick(),
    required: rand() < 0.5,
  }));
  const candidate = Array.from({ length: Math.floor(rand() * 5) }, pick);
  const weirdWeights = [Number.NaN, -1, 0, 2, Number.POSITIVE_INFINITY];
  const hits = Array.from({ length: Math.floor(rand() * 6) }, () => ({
    missing: pick(),
    via: pick(),
    weight: rand() < 0.2 ? weirdWeights[Math.floor(rand() * weirdWeights.length)]! : rand(),
  }));
  return { jobSkills, candidate, hits };
}

describe("computeMatchScore — properties (2,000 random cases)", () => {
  it("the score is always a number in [0, 1], and every credit too", () => {
    const rand = rng(42);
    for (let i = 0; i < 2_000; i++) {
      const { jobSkills, candidate, hits } = randomCase(rand);
      const r = computeMatchScore(jobSkills, candidate, hits);
      expect(Number.isFinite(r.score)).toBe(true);
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(1);
      for (const b of r.breakdown) expect(b.credit >= 0 && b.credit <= 1).toBe(true);
    }
  });

  it("adding a skill to the candidate never lowers the score", () => {
    const rand = rng(7);
    for (let i = 0; i < 2_000; i++) {
      const { jobSkills, candidate, hits } = randomCase(rand);
      const before = computeMatchScore(jobSkills, candidate, hits).score;
      const extra = POOL[Math.floor(rand() * POOL.length)]!;
      const after = computeMatchScore(jobSkills, [...candidate, extra], hits).score;
      expect(after).toBeGreaterThanOrEqual(before);
    }
  });

  it("the input order never changes the result", () => {
    const rand = rng(99);
    for (let i = 0; i < 500; i++) {
      const { jobSkills, candidate, hits } = randomCase(rand);
      const a = computeMatchScore(jobSkills, candidate, hits);
      const b = computeMatchScore(
        [...jobSkills].reverse(),
        [...candidate].reverse(),
        [...hits].reverse(),
      );
      expect(b).toEqual(a);
    }
  });
});
