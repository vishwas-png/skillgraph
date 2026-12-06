// dedupe.ts — pure functions that merge duplicate skills before they are saved.
// The ML service already dedupes, but the API defends its own tables: a duplicate name would hit
// the (resume_id, skill_id) primary key and fail the whole transaction.
import type { MlSkill, SkillLevel } from "./mlClient.js";
import type { ResumeSkill } from "./resumeService.js";
import type { JobSkill } from "./jobService.js";

const LEVEL_RANK: Record<SkillLevel, number> = {
  beginner: 1,
  intermediate: 2,
  advanced: 3,
  expert: 4,
};
const rank = (l: SkillLevel | null) => (l ? LEVEL_RANK[l] : 0);
// Names must satisfy the DB CHECK: lowercase, 1..100 chars.
const key = (name: string) => name.trim().toLowerCase().slice(0, 100);

/** Same skill twice → keep the higher level and the larger number of years. */
export function dedupeResumeSkills(skills: MlSkill[]): ResumeSkill[] {
  const byName = new Map<string, ResumeSkill>();
  for (const s of skills) {
    const name = key(s.name);
    if (!name) continue;
    const prev = byName.get(name);
    if (!prev) {
      byName.set(name, { name, level: s.level, years: s.years });
      continue;
    }
    const years = [prev.years, s.years].filter((y): y is number => y !== null);
    byName.set(name, {
      name,
      level: rank(s.level) > rank(prev.level) ? s.level : prev.level,
      years: years.length ? Math.max(...years) : null,
    });
  }
  return [...byName.values()];
}

/** Same skill twice → required wins. No flag → required (the stricter, safer reading of a JD). */
export function dedupeJobSkills(skills: MlSkill[]): JobSkill[] {
  const byName = new Map<string, JobSkill>();
  for (const s of skills) {
    const name = key(s.name);
    if (!name) continue;
    const required = s.required !== false;
    byName.set(name, { name, required: required || (byName.get(name)?.required ?? false) });
  }
  return [...byName.values()];
}
