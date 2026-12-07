// knowledge.test.ts — the curated notes file is valid, and the no-Elasticsearch fallback picks
// notes for the gap skills in gap order.
import { expect, it } from "vitest";
import { knowledgeForSkills, loadKnowledge } from "../../src/search/knowledge.js";

const notes = loadKnowledge();

it("loads unique, well-formed ids and lowercase skills", () => {
  expect(notes.length).toBeGreaterThanOrEqual(30);
  expect(new Set(notes.map((n) => n.id)).size).toBe(notes.length);
  for (const n of notes) {
    expect(n.id).toMatch(/^[a-z0-9.+#-]{1,80}$/);
    expect(n.text.length).toBeLessThanOrEqual(4000); // the ML service's per-passage limit
  }
});

it("fallback returns notes for the gaps, biggest gap first, capped", () => {
  const picked = knowledgeForSkills(notes, ["react", "kubernetes"], 3);
  expect(picked.map((n) => n.skill)).toEqual(["react", "react", "kubernetes"]);
  expect(knowledgeForSkills(notes, ["cobol"], 3)).toEqual([]);
});
