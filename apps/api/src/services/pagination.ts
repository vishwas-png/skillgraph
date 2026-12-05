// pagination.ts — the shared ?limit=&offset= query schema for every list route (docs/api.md).
import { z } from "zod";

export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type Page = z.infer<typeof pageQuery>;
