import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { getEnv } from "@/env";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

/** The `tx` object Drizzle passes into `db.transaction(async (tx) => ...)`. */
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Anything that can run queries: the database or an open transaction.
 * Service functions accept this so tests can run them inside a transaction
 * that is rolled back afterwards (nested transactions become savepoints).
 */
export type DbExecutor = Database | Transaction;

// In development, Next.js reloads modules on every edit. Keeping the pool on
// globalThis stops each reload from opening a new pool and leaking connections.
const globalForDb = globalThis as unknown as { dbPool?: Pool };

function createPool(): Pool {
  const pool = new Pool({
    connectionString: getEnv().DATABASE_URL,
    max: 10,
    // Fail fast instead of hanging a request when the database is down.
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  // An idle pooled connection that dies (DB restart, network drop) emits "error"
  // on the pool. Without a listener Node treats it as an uncaught exception and
  // the process crashes. The pool discards the broken client by itself; we only log.
  pool.on("error", (error) => {
    console.error(
      JSON.stringify({ event: "db.pool_idle_client_error", message: error.message }),
    );
  });
  return pool;
}

function getPool(): Pool {
  globalForDb.dbPool ??= createPool();
  return globalForDb.dbPool;
}

let cachedDb: Database | undefined;

export function getDb(): Database {
  cachedDb ??= drizzle(getPool(), { schema });
  return cachedDb;
}
