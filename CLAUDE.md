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
- `npm run vercel:build`: Vercel's build command; migrates only when `VERCEL_ENV=production`. Migrations and seed prefer `DATABASE_URL_UNPOOLED` (direct) over `DATABASE_URL` (pooled). Deploy guide: `docs/deploy.md`
- `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:db`: run all four before calling a slice done
- DB tests (`*.db.test.ts`) use `withRollback` from `src/test/db.ts` and the `frontdesk_test` database; assert constraint names, not just error codes

## Layout
- `src/db/schema.ts`: tables + DB constraints (source of truth for data rules)
- `src/db/seed.ts`: seed data; uses relative `.ts` imports, not `@/`, because it runs outside Next.js
- `drizzle/`: generated SQL migrations (commit them; never edit an applied one)
- `src/server/`: server-only logic. `chat/service.ts` = use cases (take a `DbExecutor` + `TurnRunner` so DB tests can roll back and fake the bot); `chat/bot.ts` = one turn: understand -> decide -> apply effects (service callback, same transaction) -> reply, never throws for LLM problems; `chat/decide.ts` = business rules (pure) + the DB `effects` a turn applies; `chat/lead-details.ts` = lead-detail validation (pure); `http.ts` = route helpers; `errors.ts` = AppError types
- `src/server/llm/`: `openrouter.ts` = fetch client (timeouts, retries, errors in 200 bodies); `understanding.ts` = zod schema of the LLM's answer (JSON Schema generated from it); `prompts/*.vN.ts` = versioned prompts; `steps.ts` = the two LLM calls + llm_calls records
- `evals/`: `understand.cases.ts` + `npm run eval` (single messages) and `conversations.cases.ts` + `npm run eval:chat` (whole chats, test DB); real API calls, never in CI; results in `evals/results/`. After changing a prompt or a business rule, run both
- `src/app/api/`: thin route handlers: validate with zod, call the service, wrap in `handleRoute`
- `src/lib/chat/contracts.ts`: request schemas + response types shared by API and UI
- `src/components/ui/`: shadcn components (base-nova preset, Base UI underneath). Add more with `npx shadcn@4.24.1 add <name>`; don't hand-edit unless needed
- `src/components/chat/`: chat UI (client components); `decision-trace.tsx` = per-reply debug view
- `src/server/nudges/`: `rules.ts` = who can be nudged + the fixed nudge text (pure); `service.ts` = send (contact row locked), list, mark replied (called by `sendMessage`). Server Action in `src/app/admin/nudges/actions.ts`
- `src/server/admin/queries.ts`: read-only admin queries; `src/server/admin/tickets.ts` = resolve a ticket; `src/server/admin/usage.ts` = LLM cost report (`/admin/usage`); `src/server/chat/cards.ts` = result cards worked out from `bot_decisions.effects` (Server Action in `src/app/admin/tickets/actions.ts`); `src/app/admin/*` + `src/components/admin/*`: leads/tickets pages (server components: `await connection()` inside `<Suspense>`)

## Rules
- The LLM only extracts intent and details. Business rules and all DB writes live in code; the LLM never triggers a write.
- One message turn = one DB transaction. Never leave half-saved leads or tickets.
- Duplicates are prevented by DB constraints, not only by app checks.
- Schema changes only via drizzle-kit migrations; review the generated SQL.
- Validate every boundary with zod: request bodies, LLM output, env vars.
- Never log or persist the user's OpenRouter key (BYOK) or any secret. Turn logs hold ids, intent, action, model, latency, cost; never message text.
- Changing a prompt: copy to a new `vN` file, bump the version string, run `npm run eval`, compare with the last saved result.
- Unit tests never call OpenRouter: pass fake `ClientDeps` (`src/test/fake-openrouter.ts`) or a fake `TurnRunner`.
- GET route handlers that touch the DB call `await connection()` first (Cache Components).
- Pages that read dynamic `params` wrap them in `<Suspense>` (Cache Components).
- Base UI `render` prop: a `Button` that renders a `<Link>` needs `nativeButton={false}`.
- Order messages by `messages.seq`, never `created_at` (same timestamp within a transaction).
- Read `node_modules/next/dist/docs/` before using a Next.js API you are unsure of.
- Record meaningful decisions in `docs/decisions.md`.
- The product name is Frontdesk. Never use the company name from the brief in code, docs, UI, seed data or bot replies.
