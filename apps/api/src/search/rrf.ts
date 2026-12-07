// rrf.ts — Reciprocal Rank Fusion: merges ranked lists (here: BM25 keyword hits and kNN vector
// hits) into one ranking. Pure function, so it's unit-tested and explainable in one line:
//   score(doc) = Σ over lists of 1 / (k + rank_in_that_list)      (rank starts at 1)
// RRF uses only RANKS, not raw scores, so it doesn't matter that BM25 scores (unbounded) and
// cosine similarities (0..1) are on different scales. k = 60 is the value from the original paper.

export const RRF_K = 60;

export interface Fused {
  id: string;
  score: number;
  ranks: (number | null)[]; // rank in each input list (null = absent): shows WHY it ranked here
}

export function rrf(lists: string[][], k = RRF_K): Fused[] {
  const byId = new Map<string, Fused>();
  lists.forEach((list, li) => {
    // A duplicate id inside one list counts once, at its best (first) rank.
    const seen = new Set<string>();
    list.forEach((id, i) => {
      if (seen.has(id)) return;
      seen.add(id);
      const entry = byId.get(id) ?? { id, score: 0, ranks: lists.map(() => null) };
      entry.score += 1 / (k + i + 1);
      entry.ranks[li] = i + 1;
      byId.set(id, entry);
    });
  });
  // Ties → id order, so the result never depends on Map iteration order.
  return [...byId.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
