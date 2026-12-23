import { describe, expect, it } from "vitest";

import { DEFAULT_OPENROUTER_MODEL, parseEnv } from "./env";

describe("parseEnv", () => {
  it("accepts a postgres URL", () => {
    const env = parseEnv({ DATABASE_URL: "postgres://user:pw@localhost:5432/db" });
    expect(env.DATABASE_URL).toBe("postgres://user:pw@localhost:5432/db");
  });

  it("accepts the postgresql:// scheme", () => {
    expect(() =>
      parseEnv({ DATABASE_URL: "postgresql://user:pw@localhost:5432/db" }),
    ).not.toThrow();
  });

  it("rejects a missing DATABASE_URL", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it("rejects a non-postgres URL", () => {
    expect(() => parseEnv({ DATABASE_URL: "mysql://localhost/db" })).toThrow(
      /postgres/,
    );
  });

  it("does not echo the secret value in the error message", () => {
    const secret = "not-a-url-but-a-secret-value";
    expect(() => parseEnv({ DATABASE_URL: secret })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(secret) }),
    );
  });
});

describe("parseEnv: LLM settings", () => {
  const base = { DATABASE_URL: "postgres://user:pw@localhost:5432/db" };

  it("treats a missing or blank OPENROUTER_API_KEY as not set", () => {
    expect(parseEnv(base).OPENROUTER_API_KEY).toBeUndefined();
    expect(parseEnv({ ...base, OPENROUTER_API_KEY: "  " }).OPENROUTER_API_KEY).toBeUndefined();
  });

  it("uses the default model when OPENROUTER_MODEL is not set", () => {
    expect(parseEnv(base).OPENROUTER_MODEL).toBe(DEFAULT_OPENROUTER_MODEL);
    expect(parseEnv({ ...base, OPENROUTER_MODEL: "some/model" }).OPENROUTER_MODEL).toBe("some/model");
  });
});
