import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Mirror the "@/*" path alias from tsconfig.json.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    projects: [
      {
        // Fast tests with no database: `npm run test`
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "evals/**/*.test.ts"],
          exclude: ["src/**/*.db.test.ts"],
        },
      },
      {
        // Real Postgres (needs `docker compose up`): `npm run test:db`
        extends: true,
        test: {
          name: "db",
          include: ["src/**/*.db.test.ts"],
          globalSetup: ["src/test/db-global-setup.ts"],
        },
      },
      {
        // Real, paid LLM calls: `npm run eval`. Never part of `npm test` or CI.
        extends: true,
        test: {
          name: "eval",
          include: ["evals/**/*.eval.ts"],
        },
      },
      {
        // Whole scripted conversations: real LLM calls + the test database
        // (rolled back): `npm run eval:chat`. Never part of `npm test` or CI.
        extends: true,
        test: {
          name: "eval-chat",
          include: ["evals/**/*.chat-eval.ts"],
          globalSetup: ["src/test/db-global-setup.ts"],
        },
      },
    ],
  },
});
