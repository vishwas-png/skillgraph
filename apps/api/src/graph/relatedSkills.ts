// relatedSkills.ts — loads and checks related-skills.json. A bad weight in the file fails here,
// at seed time, instead of silently distorting scores later.
import data from "./related-skills.json" with { type: "json" };

export interface SeedEdge {
  a: string;
  b: string;
  weight: number;
}

export function loadSeedEdges(): SeedEdge[] {
  return data.edges.map((e) => {
    if (!(e.weight > 0 && e.weight <= 1))
      throw new Error(`bad weight for ${e.a}-${e.b}: ${e.weight}`);
    if (e.a === e.b || e.a !== e.a.toLowerCase() || e.b !== e.b.toLowerCase()) {
      throw new Error(`bad edge ${e.a}-${e.b}: names must be different and lowercase`);
    }
    return { a: e.a, b: e.b, weight: e.weight };
  });
}
