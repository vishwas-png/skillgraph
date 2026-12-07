// rrf.test.ts — Reciprocal Rank Fusion: the exact formula, agreement beats one strong list,
// duplicates, empty lists, and deterministic tie-breaking.
import { describe, expect, it } from "vitest";
import { rrf, RRF_K } from "../../src/search/rrf.js";

describe("rrf", () => {
  it("computes Σ 1/(k + rank) per document", () => {
    const [b, a] = rrf([["a", "b"], ["b"]]);
    expect(b!.id).toBe("b"); // in both lists
    expect(b!.score).toBeCloseTo(1 / (RRF_K + 2) + 1 / (RRF_K + 1), 12);
    expect(a!.score).toBeCloseTo(1 / (RRF_K + 1), 12);
    expect(b!.ranks).toEqual([2, 1]);
    expect(a!.ranks).toEqual([1, null]);
  });

  it("a doc ranked fairly well in BOTH lists beats one ranked first in only one", () => {
    const fused = rrf([
      ["keywordOnly", "both"],
      ["vectorOnly", "both"],
    ]);
    expect(fused[0]!.id).toBe("both");
  });

  it("counts a duplicate inside one list once, at its best rank", () => {
    const [x] = rrf([["x", "x", "x"]]);
    expect(x!.score).toBeCloseTo(1 / (RRF_K + 1), 12);
  });

  it("handles empty input and empty lists", () => {
    expect(rrf([])).toEqual([]);
    expect(rrf([[], []])).toEqual([]);
    expect(rrf([["a"], []]).map((f) => f.id)).toEqual(["a"]);
  });

  it("breaks ties by id, so output never depends on input order quirks", () => {
    expect(rrf([["b"], ["a"]]).map((f) => f.id)).toEqual(["a", "b"]);
  });

  it("works on ranks alone (no raw scores needed)", () => {
    // p and r: ranks 1 and 3 → 1/61 + 1/63; q: rank 2 twice → 2/62, which is smaller.
    expect(
      rrf([
        ["p", "q", "r"],
        ["r", "q", "p"],
      ]).map((f) => f.id),
    ).toEqual(["p", "r", "q"]);
  });
});
