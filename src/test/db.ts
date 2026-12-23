/**
 * Helpers for DB integration tests. Each test runs inside a transaction that is
 * always rolled back, so tests never leave data behind and can run in parallel.
 */
import { randomInt, randomUUID } from "node:crypto";
import { TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, inject } from "vitest";

import type { DbExecutor } from "@/db";
import * as schema from "@/db/schema";

/** Postgres error codes we assert on. */
export const PG = {
  uniqueViolation: "23505",
  checkViolation: "23514",
  notNullViolation: "23502",
} as const;

const pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 5 });
const testDb = drizzle(pool, { schema });
afterAll(() => pool.end());

/**
 * Runs `fn` inside a Drizzle transaction and then rolls it back.
 * Code under test that opens its own `db.transaction(...)` gets a savepoint
 * inside this outer transaction, so its writes are rolled back too.
 */
export async function withRollback(fn: (db: DbExecutor) => Promise<void>): Promise<void> {
  try {
    await testDb.transaction(async (tx) => {
      await fn(tx);
      tx.rollback(); // throws TransactionRollbackError, which ends the transaction
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
}

/** A random valid E.164 phone, so parallel tests never wait on each other's rows. */
export function randomPhone(): string {
  return `+9199${randomInt(10_000_000, 99_999_999)}`;
}

/** Inserts a program, a contact and a conversation: the minimum most tests need. */
export async function createConversationFixture(db: DbExecutor) {
  const [program] = await db
    .insert(schema.programs)
    .values({ slug: `test-${randomUUID()}`, name: "Test Program" })
    .returning();
  const [contact] = await db
    .insert(schema.contacts)
    .values({ phone: randomPhone() })
    .returning();
  const [conversation] = await db
    .insert(schema.conversations)
    .values({ contactId: contact.id })
    .returning();
  return { program, contact, conversation };
}
