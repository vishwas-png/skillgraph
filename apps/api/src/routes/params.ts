// params.ts — shared zod schemas for path params. A non-UUID id fails here with 400,
// before any SQL runs (Postgres would otherwise throw "invalid input syntax for type uuid" → 500).
import { z } from "zod";

export const idParam = z.object({ id: z.uuid("id must be a UUID") });
