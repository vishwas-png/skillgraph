// dedupe.test.ts — merging duplicate skills before saving.
import { describe, expect, it } from "vitest";
import { dedupeJobSkills, dedupeResumeSkills } from "../../src/services/dedupe.js";
import type { MlSkill } from "../../src/services/mlClient.js";

const s = (name: string, extra: Partial<MlSkill> = {}): MlSkill => ({
  name,
  level: null,
  years: null,
  required: null,
  ...extra,
});

describe("dedupeResumeSkills", () => {
  it("keeps one entry per name with the highest level and most years", () => {
    const out = dedupeResumeSkills([
      s("python", { level: "beginner", years: 5 }),
      s("Python ", { level: "expert", years: null }),
      s("docker"),
    ]);
    expect(out).toEqual([
      { name: "python", level: "expert", years: 5 },
      { name: "docker", level: null, years: null },
    ]);
  });

  it("drops empty names and lowercases (the DB CHECK requires lowercase)", () => {
    expect(dedupeResumeSkills([s("  "), s("React")])).toEqual([
      { name: "react", level: null, years: null },
    ]);
  });
});

describe("dedupeJobSkills", () => {
  it("required wins in either order; a missing flag means required", () => {
    expect(
      dedupeJobSkills([
        s("go", { required: false }),
        s("go", { required: true }),
        s("rust", { required: true }),
        s("rust", { required: false }),
        s("sql"),
        s("css", { required: false }),
      ]),
    ).toEqual([
      { name: "go", required: true },
      { name: "rust", required: true },
      { name: "sql", required: true },
      { name: "css", required: false },
    ]);
  });
});
