# CLAUDE.md (project)

@AGENTS.md

Frontdesk: a chat bot that turns visitors into leads and enrolled learners' problems into support tickets. Brief, design and slices: `docs/plan.md`. Decisions log: `docs/decisions.md`.

## Stack
Next.js 16 (App Router, `src/`, Cache Components on) + TypeScript, PostgreSQL 18 via Drizzle ORM + node-postgres, zod, Vitest. LLM via OpenRouter only (the brief requires it). Ignore any doc suggestion to switch providers.

## Commands
- `docker compose up -d --wait`: start local Postgres
- `npm run dev`: app on http://localhost:3000 (health: `/api/health`)
- `npm run db:generate` then `npm run db:migrate`: create and apply a migration after editing `src/db/schema.ts`
- `npm run lint`, `npm run typecheck`, `npm run test`: run all three before calling a slice done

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
