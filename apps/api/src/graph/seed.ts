// seed.ts — creates the Neo4j constraints and loads the curated RELATED_TO edges.
// Idempotent: MERGE + IF NOT EXISTS, so running it twice changes nothing. Run: `npm run seed`.
import { pathToFileURL } from "node:url";
import { loadSeedEdges } from "./relatedSkills.js";
import { Neo4jGraph } from "./neo4jGraph.js";

export async function seedGraph(graph: Neo4jGraph): Promise<number> {
  await graph.ensureConstraints();
  const edges = loadSeedEdges();
  await graph.seedRelated(edges);
  return edges.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const graph = new Neo4jGraph(
    process.env.NEO4J_URI ?? "bolt://localhost:7687",
    process.env.NEO4J_USER ?? "neo4j",
    process.env.NEO4J_PASSWORD ?? "skillgraph_dev",
  );
  seedGraph(graph)
    .then((n) => console.log(`seeded constraints + ${n} RELATED_TO edges`))
    .catch((err: unknown) => {
      console.error("seed failed:", err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => graph.close());
}
