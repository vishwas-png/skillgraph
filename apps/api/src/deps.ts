// deps.ts — everything the app needs from the outside world, passed in rather than imported.
// Tests build the app with the real test DB but a fake ML client / fake graph ("dependency injection").
import type { Config } from "./config.js";
import type { Db } from "./db/pool.js";
import type { GraphClient } from "./graph/graph.js";
import type { SearchClient } from "./search/search.js";
import type { MlClient } from "./services/mlClient.js";

export interface AppDeps {
  config: Config;
  db: Db;
  ml: MlClient;
  graph: GraphClient;
  search: SearchClient | null; // null = Elasticsearch not configured (ES_URL empty)
}
