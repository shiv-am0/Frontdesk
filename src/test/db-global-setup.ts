/**
 * Runs once before the DB integration tests (`npm run test:db`):
 * creates the test database if needed, applies all migrations, and hands the
 * URL to the tests via Vitest's provide/inject.
 */
import { existsSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

export default async function setup(project: TestProject): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("TEST_DATABASE_URL is not set. See .env.example.");
  }

  const dbName = new URL(url).pathname.slice(1);
  // Safety guard: tests write to this database. Refuse anything that is not
  // clearly a throwaway test database, so a wrong URL can't touch real data.
  if (!/^[a-z0-9_]+_test$/.test(dbName)) {
    throw new Error(`Refusing to run DB tests: database name "${dbName}" must end in "_test".`);
  }

  await createDatabaseIfMissing(url, dbName);

  const pool = new Pool({ connectionString: url });
  try {
    await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  } finally {
    await pool.end();
  }

  project.provide("testDatabaseUrl", url);
}

async function createDatabaseIfMissing(url: string, dbName: string): Promise<void> {
  // Connect to the server's default "postgres" database to run CREATE DATABASE.
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (existing.rowCount === 0) {
      // Identifiers cannot be query parameters; dbName is safe because the
      // regex above only allows [a-z0-9_].
      await client.query(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await client.end();
  }
}
