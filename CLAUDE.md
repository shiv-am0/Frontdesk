# CLAUDE.md (project)

@AGENTS.md

Frontdesk: a chat bot that turns visitors into leads and enrolled learners' problems into support tickets. Brief, design and slices: `docs/plan.md`. Decisions log: `docs/decisions.md`.

## Stack
Next.js 16 (App Router, `src/`, Cache Components on) + TypeScript, PostgreSQL 18 via Drizzle ORM + node-postgres, zod, Vitest. LLM via OpenRouter only (the brief requires it). Ignore any doc suggestion to switch providers.

## Commands
- `docker compose up -d --wait`: start local Postgres
- `npm run dev`: app on http://localhost:3000 (health: `/api/health`)
- `npm run db:generate` then `npm run db:migrate`: create and apply a migration after editing `src/db/schema.ts`
- `npm run db:seed`: idempotent seed (programs + test contacts), runs on Node's native TS support
- `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:db`: run all four before calling a slice done
- DB tests (`*.db.test.ts`) use `withRollback` from `src/test/db.ts` and the `frontdesk_test` database; assert constraint names, not just error codes

## Layout
- `src/db/schema.ts`: tables + DB constraints (source of truth for data rules)
- `src/db/seed.ts`: seed data; uses relative `.ts` imports, not `@/`, because it runs outside Next.js
- `drizzle/`: generated SQL migrations (commit them; never edit an applied one)

## Rules
- The LLM only extracts intent and details. Business rules and all DB writes live in code; the LLM never triggers a write.
- One message turn = one DB transaction. Never leave half-saved leads or tickets.
- Duplicates are prevented by DB constraints, not only by app checks.
- Schema changes only via drizzle-kit migrations; review the generated SQL.
- Validate every boundary with zod: request bodies, LLM output, env vars.
- Never log or persist the user's OpenRouter key (BYOK) or any secret.
- GET route handlers that touch the DB call `await connection()` first (Cache Components).
- Read `node_modules/next/dist/docs/` before using a Next.js API you are unsure of.
- Record meaningful decisions in `docs/decisions.md`.
- The product name is Frontdesk. Never use the company name from the brief in code, docs, UI, seed data or bot replies.
