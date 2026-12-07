// elastic.test.ts — the real Elasticsearch requests (src/search/elastic.ts) against a real ES.
// Mocks can't catch a wrong mapping or query DSL. Uses throwaway indices (unique prefix) and
// deletes them afterwards. Runs only when TEST_ES_URL is set (CI sets it; locally:
// `docker compose --profile search up -d` then TEST_ES_URL=http://localhost:9200 npm test).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EsSearch } from "../../src/search/elastic.js";
import { rrf } from "../../src/search/rrf.js";
import { fakeVector } from "../fakes.js";

const URL = process.env.TEST_ES_URL;
const prefix = `test-${randomUUID().slice(0, 8)}`;
const vec = (t: string) => [...fakeVector(t), ...new Array<number>(384 - 16).fill(0)]; // 384 dims
const doc = (
  jobId: string,
  userId: string,
  title: string,
  skills: string[],
  description: string,
) => ({
  jobId,
  userId,
  title,
  description,
  skills,
  vector: vec(`${title} ${skills.join(" ")}`),
});

describe.skipIf(!URL)("EsSearch against a real Elasticsearch", () => {
  const es = new EsSearch(URL ?? "", 10_000, prefix);

  beforeAll(async () => {
    await es.ensureIndices();
    await es.ensureIndices(); // idempotent: second call must not fail on "already exists"
    await es.indexJob(
      doc("j1", "u1", "Backend engineer", ["python", "postgresql"], "APIs in Python"),
    );
    await es.indexJob(doc("j2", "u1", "Data engineer", ["python", "kubernetes"], "Pipelines"));
    await es.indexJob(doc("j3", "u1", "Frontend developer", ["react"], "UI work"));
    await es.indexJob(doc("j4", "u2", "Backend engineer", ["python", "postgresql"], "Same as j1"));
    await es.indexKnowledge([
      {
        id: "react-1",
        skill: "react",
        title: "React basics",
        text: "Components, props and state.",
        vector: vec("react components"),
      },
      {
        id: "k8s-1",
        skill: "kubernetes",
        title: "Kubernetes basics",
        text: "Pods and deployments.",
        vector: vec("kubernetes pods"),
      },
    ]);
  });
  afterAll(async () => {
    await fetch(`${URL}/${prefix}-jobs,${prefix}-knowledge`, { method: "DELETE" });
  });

  it("similar jobs: both lists only contain this user's other jobs", async () => {
    const lists = await es.similarJobs({
      userId: "u1",
      text: "Backend engineer python postgresql",
      vector: vec("Backend engineer python postgresql"),
      excludeId: "j1",
      size: 10,
    });
    for (const list of [lists.keyword, lists.vector]) {
      expect(list).not.toContain("j1"); // never the job itself
      expect(list).not.toContain("j4"); // never another user's job
    }
    expect(lists.vector.sort()).toEqual(["j2", "j3"]);
    expect(lists.keyword[0]).toBe("j2"); // shares "engineer" and "python"
    expect(rrf([lists.keyword, lists.vector])[0]!.id).toBe("j2");
  });

  it("works keyword-only when there is no query vector", async () => {
    const lists = await es.similarJobs({
      userId: "u1",
      text: "react",
      vector: null,
      excludeId: "j1",
      size: 5,
    });
    expect(lists).toEqual({ keyword: ["j3"], vector: [] });
  });

  it("knowledge: the gap skill's note ranks first", async () => {
    const lists = await es.knowledge({
      text: "how do I start?",
      vector: vec("react components"),
      skills: ["react"],
      size: 5,
    });
    expect(lists.keyword[0]).toBe("react-1");
    expect(lists.vector[0]).toBe("react-1");
  });

  it("upsert by id replaces, delete is idempotent", async () => {
    await es.indexJob(doc("j3", "u1", "Mobile developer", ["swift"], "iOS"));
    const after = await es.similarJobs({
      userId: "u1",
      text: "swift",
      vector: null,
      excludeId: "x",
      size: 5,
    });
    expect(after.keyword).toEqual(["j3"]);
    await es.deleteJob("j3");
    await es.deleteJob("j3"); // already gone: must not throw
    const gone = await es.similarJobs({
      userId: "u1",
      text: "swift",
      vector: null,
      excludeId: "x",
      size: 5,
    });
    expect(gone.keyword).toEqual([]);
  });
});

it("unreachable Elasticsearch → SearchUnavailableError (callers fall back)", async () => {
  const es = new EsSearch("http://127.0.0.1:1", 1_000, prefix);
  await expect(es.ensureIndices()).rejects.toThrow(/unreachable/);
  await expect(
    es.similarJobs({ userId: "u", text: "x", vector: null, excludeId: "y", size: 1 }),
  ).rejects.toMatchObject({ name: "SearchUnavailableError" });
});
