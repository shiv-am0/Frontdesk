import { z } from "zod";

/**
 * Server-side environment variables, validated once with zod.
 *
 * Parsing is lazy (on first call, not at import time) so that tooling which
 * merely imports this module, such as `next build`, does not crash when a
 * variable is only needed at request time.
 */
const envSchema = z.object({
  DATABASE_URL: z
    .url()
    .refine((value) => /^postgres(ql)?:\/\//.test(value), {
      message: "DATABASE_URL must be a postgres:// or postgresql:// URL",
    }),
});

export type Env = z.infer<typeof envSchema>;

/** Validate a raw environment object. Throws with a readable list of problems. */
export function parseEnv(raw: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    // Report variable names and problems only, never the values (they may be secrets).
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  return result.data;
}

let cachedEnv: Env | undefined;

export function getEnv(): Env {
  cachedEnv ??= parseEnv(process.env);
  return cachedEnv;
}
