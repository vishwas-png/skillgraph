// validate.ts — parse untrusted input with a zod schema at the edge of the app.
// On failure: 400 VALIDATION_ERROR with one {path, message} per problem. On success: typed data.
import type { z } from "zod";
import { badRequest } from "../errors.js";

export function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
  what = "request",
): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      path: i.path.join("."),
      message: i.message,
    }));
    throw badRequest(`Invalid ${what}`, details);
  }
  return result.data;
}
