import type { FieldErrors, Resolver } from "react-hook-form";
import type { ZodType } from "zod";

/**
 * A minimal react-hook-form resolver for a zod schema (the @hookform/resolvers package is not a dependency).
 * The first issue per field wins; its `message` is an i18n key that the form translates.
 */
export function zodResolver<T extends Record<string, unknown>>(schema: ZodType<T>): Resolver<T> {
  return async (values) => {
    const result = schema.safeParse(values);
    if (result.success) return { values: result.data, errors: {} };
    const errors: Record<string, { type: string; message: string }> = {};
    for (const issue of result.error.issues) {
      const name = String(issue.path[0] ?? "");
      if (name && !errors[name]) errors[name] = { type: "validate", message: issue.message };
    }
    return { values: {}, errors: errors as FieldErrors<T> };
  };
}
