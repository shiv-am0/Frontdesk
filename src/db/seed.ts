/**
 * Seed data so the app can be tested on a fresh setup.
 * Run with: npm run db:seed   (safe to run many times)
 *
 * Runs on Node's built-in TypeScript support, outside Next.js, so it uses
 * relative imports with .ts extensions instead of the "@/..." alias.
 */
import { existsSync } from "node:fs";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { parseEnv } from "../env.ts";
import * as schema from "./schema.ts";

type ProgramSlug = "product-management" | "data-analytics" | "backend-engineering";

const PROGRAMS: { slug: ProgramSlug; name: string }[] = [
  { slug: "product-management", name: "Product Management" },
  { slug: "data-analytics", name: "Data Analytics" },
  { slug: "backend-engineering", name: "Backend Engineering" },
];

type SeedContact = {
  phone: string;
  fullName?: string;
  email?: string;
  yearsExperience?: number;
  currentPosition?: string;
  interestedIn?: ProgramSlug;
  enrolledIn?: { program: ProgramSlug; cohort: string };
  notInterested?: boolean;
};

const CONTACTS: SeedContact[] = [
  // Enrolled learners: can raise support tickets.
  {
    phone: "+919800000001",
    fullName: "Aarav Sharma",
    email: "aarav.sharma@example.com",
    yearsExperience: 3,
    currentPosition: "Business Analyst at Zeta",
    enrolledIn: { program: "data-analytics", cohort: "Cohort 12" },
  },
  {
    phone: "+919800000002",
    fullName: "Meera Iyer",
    email: "meera.iyer@example.com",
    yearsExperience: 5,
    currentPosition: "Associate PM at Swiggy",
    enrolledIn: { program: "product-management", cohort: "Cohort 8" },
  },
  {
    phone: "+919800000003",
    fullName: "Kabir Singh",
    email: "kabir.singh@example.com",
    yearsExperience: 1.5,
    currentPosition: "Software Engineer at Acme",
    enrolledIn: { program: "backend-engineering", cohort: "Cohort 5" },
  },
  // Past visitors who never finished signing up: candidates for nudges.
  {
    phone: "+919800000004",
    fullName: "Riya Patel",
    interestedIn: "data-analytics",
  },
  {
    phone: "+919800000005",
    interestedIn: "product-management", // left after the first message, no name known
  },
  {
    phone: "+919800000006",
    fullName: "Rohan Gupta",
    email: "rohan.gupta@example.com",
    yearsExperience: 0,
    interestedIn: "backend-engineering", // only current position is missing
  },
  {
    phone: "+919800000008",
    fullName: "Ishaan Mehta",
    email: "ishaan.mehta@example.com",
    yearsExperience: 2,
    currentPosition: "QA Engineer at Infosys",
    interestedIn: "backend-engineering", // every detail known: a "yes" to a nudge signs them up at once
  },
  // Said "don't contact me": must never be nudged.
  {
    phone: "+919800000007",
    fullName: "Neha Verma",
    interestedIn: "product-management",
    notInterested: true,
  },
];

async function main(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const { DATABASE_URL } = parseEnv(process.env);
  // Like migrations, seeding prefers a direct connection when one is given.
  const url = process.env.DATABASE_URL_UNPOOLED || DATABASE_URL;

  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5_000 });
  const db = drizzle(pool, { schema });

  try {
    // One transaction: either everything is seeded or nothing is.
    await db.transaction(async (tx) => {
      const programRows = await tx
        .insert(schema.programs)
        .values(PROGRAMS)
        .onConflictDoUpdate({
          target: schema.programs.slug,
          set: { name: sql`excluded.name` },
        })
        .returning({ id: schema.programs.id, slug: schema.programs.slug });

      const programId = (slug: ProgramSlug): number => {
        const row = programRows.find((p) => p.slug === slug);
        if (!row) throw new Error(`Unknown program slug: ${slug}`);
        return row.id;
      };

      for (const c of CONTACTS) {
        const values = {
          phone: c.phone,
          fullName: c.fullName ?? null,
          email: c.email ?? null,
          yearsExperience: c.yearsExperience ?? null,
          currentPosition: c.currentPosition ?? null,
          interestedProgramId: c.interestedIn ? programId(c.interestedIn) : null,
          enrolledProgramId: c.enrolledIn ? programId(c.enrolledIn.program) : null,
          enrolledCohort: c.enrolledIn?.cohort ?? null,
          notInterestedAt: c.notInterested ? new Date() : null,
        };
        // Re-running the seed resets each seeded contact to its known starting state.
        await tx
          .insert(schema.contacts)
          .values(values)
          .onConflictDoUpdate({ target: schema.contacts.phone, set: values });
      }

      // Seeded contacts start with no chats, leads or tickets, so remove what was
      // made while testing them. Children first, because of the foreign keys.
      // Other phone numbers are never touched.
      const seeded = tx
        .select({ id: schema.contacts.id })
        .from(schema.contacts)
        .where(inArray(schema.contacts.phone, CONTACTS.map((c) => c.phone)));
      const seededChats = tx
        .select({ id: schema.conversations.id })
        .from(schema.conversations)
        .where(inArray(schema.conversations.contactId, seeded));
      const seededDecisions = tx
        .select({ id: schema.botDecisions.id })
        .from(schema.botDecisions)
        .where(inArray(schema.botDecisions.conversationId, seededChats));
      await tx.delete(schema.nudges).where(inArray(schema.nudges.contactId, seeded));
      await tx.delete(schema.llmCalls).where(inArray(schema.llmCalls.decisionId, seededDecisions));
      await tx.delete(schema.botDecisions).where(inArray(schema.botDecisions.conversationId, seededChats));
      await tx.delete(schema.leads).where(inArray(schema.leads.contactId, seeded));
      await tx.delete(schema.tickets).where(inArray(schema.tickets.contactId, seeded));
      await tx.delete(schema.messages).where(inArray(schema.messages.conversationId, seededChats));
      await tx.delete(schema.conversations).where(inArray(schema.conversations.contactId, seeded));
    });

    console.log(`Seeded ${PROGRAMS.length} programs and ${CONTACTS.length} contacts.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
