// knowledge.ts — loads the curated learning notes (knowledge.json) used by the advice chat.
// Validated at load time, like related-skills.json: bad data fails loudly, not silently.
import data from "./knowledge.json" with { type: "json" };

export interface KnowledgeEntry {
  id: string;
  skill: string;
  title: string;
  text: string;
}

const ID = /^[a-z0-9.+#-]{1,80}$/; // the same pattern the ML service enforces on passage ids

export function loadKnowledge(): KnowledgeEntry[] {
  const ids = new Set<string>();
  return data.entries.map((e) => {
    if (!ID.test(e.id) || ids.has(e.id)) throw new Error(`bad or duplicate knowledge id: ${e.id}`);
    if (e.skill !== e.skill.toLowerCase()) throw new Error(`skill must be lowercase: ${e.skill}`);
    ids.add(e.id);
    return { id: e.id, skill: e.skill, title: e.title, text: e.text };
  });
}

/** Fallback retrieval when Elasticsearch is down: entries whose skill is one of the gaps,
 *  in gap order (biggest gap first). No ranking magic, but the chat still works. */
export function knowledgeForSkills(
  entries: KnowledgeEntry[],
  skills: string[],
  size: number,
): KnowledgeEntry[] {
  return skills.flatMap((s) => entries.filter((e) => e.skill === s)).slice(0, size);
}
