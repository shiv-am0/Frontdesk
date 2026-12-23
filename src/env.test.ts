import { describe, expect, it } from "vitest";

import { parseEnv } from "./env";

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
