/**
 * Helpers for DB integration tests. Each test runs inside a transaction that is
 * always rolled back, so tests never leave data behind and can run in parallel.
 */
import { randomInt, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, inject } from "vitest";

import type { Database } from "@/db";
import * as schema from "@/db/schema";

/** Postgres error codes we assert on. */
export const PG = {
  uniqueViolation: "23505",
  checkViolation: "23514",
  notNullViolation: "23502",
} as const;

const pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 5 });
afterAll(() => pool.end());

export async function withRollback(fn: (db: Database) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await fn(drizzle(client, { schema }));
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

/** A random valid E.164 phone, so parallel tests never wait on each other's rows. */
export function randomPhone(): string {
  return `+9199${randomInt(10_000_000, 99_999_999)}`;
}

/** Inserts a program, a contact and a conversation: the minimum most tests need. */
export async function createConversationFixture(db: Database) {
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
