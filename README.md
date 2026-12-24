# Frontdesk

A chat bot for an online learning company: it turns website visitors into sales leads and turns enrolled learners' problems into support tickets.

> Work in progress. See `docs/plan.md` for the plan and `docs/decisions.md` for design decisions.

## Requirements

- Node.js 24 or newer
- Docker (for local PostgreSQL)

## Local setup

```bash
cp .env.example .env
npm install
docker compose up -d --wait
npm run db:migrate
npm run db:seed
npm run dev
```

Open http://localhost:3000. Health check: http://localhost:3000/api/health

## Using the app

1. Click **New chat** and enter a phone number (any format: `98000 00001`, `+91-98000-00001`, `09800000001`). The bot identifies people by phone number, like WhatsApp: one chat per person, so a number that already has a chat reopens it. The chat header shows who they are: **Enrolled** (set by staff), **Signed up** for a program (a lead the bot created), or **Visitor**, and it updates as the bot learns their name or signs them up.
2. Type a message and press Enter.
3. Click a chat in the left list to switch between people.

The bot needs an OpenRouter API key. Either put `OPENROUTER_API_KEY=sk-or-v1-...` in `.env` (used for everyone on this server), or click the **key icon** in the sidebar and enter your own key (BYOK: kept only in your browser, sent with each message, never stored on the server). Get a key at https://openrouter.ai/keys; setting a credit limit on it (e.g. $1) is a good safety cap.

### Signing up for a program (lead flow)

Say you want a program ("I want to join data analytics"). The bot asks for what it doesn't know yet, two details at a time: full name, email, years of experience, current role. Your phone number is the one you're chatting from. You can answer in any order, several at once, or correct something later ("actually my email is ..."). Invalid answers (an email like `priya@gmail`) are not saved; the bot asks again. Once everything is known it creates the lead and repeats your details back. Details are remembered across chats, so nobody is asked twice, and the same person can't get two leads for the same program.

Try it with seed data: `+919800000006` (Rohan) only lacks a current role, so the bot asks one question and the lead is created. `+919800000001` (Aarav, enrolled in Data Analytics) is told he's already enrolled there, but can sign up for another program.

### Reporting a problem (support tickets)

Enrolled learners can report a problem ("I can't log in, the OTP never comes"). The bot raises a ticket with a category (Login, Payment, Recording or Other) and replies with its ID, e.g. `TKT-1001`. Later messages about the same problem in that chat ("I already tried resetting my password") are added to the same ticket instead of opening a new one; a different problem opens a second ticket. If the problem is vague ("it's not working"), the bot asks one question; if it's still unclear after that, it raises an Other ticket with the learner's own words so support can follow up. People who aren't enrolled get no ticket: the bot asks them to message from their registered number, or offers to help them choose a program.

Try it with seed data: `+919800000001` (Aarav), `+919800000002` (Meera) and `+919800000003` (Kabir) are enrolled learners.

## How the bot handles a message

1. **Understand** (LLM call 1): the model fills a strict JSON form: intent (`lead_interest`, `issue_report`, `provide_details`, `opt_out`, `greeting`, `other`) plus any details or problem description.
2. **Decide** (code, `src/server/chat/decide.ts`): business rules pick the action and the database changes. The LLM never saves anything.
3. **Save** (code): the changes are written, in the same transaction as the messages.
4. **Reply** (LLM call 2): the model turns the action into a natural message, told real results such as the new ticket ID. If that call fails, a fixed reply is used.

Every turn is logged: `bot_decisions` (intent, extracted details, action, error, and `effects`: what it changed in the database, e.g. a created lead or ticket) and `llm_calls` (model, latency, tokens, cost, raw output). If the LLM is unreachable, the key is missing or wrong, or the output is invalid, the person still gets a sensible reply and the reason is logged.

## Seeing what the bot did

- **Why did the bot say that?** In any chat, click the **bug icon** (top right). Under each bot reply a line appears, e.g. `issue_report → create_ticket · TKT-1001 created · 2.6 s · $0.00022`. Click it to see what the LLM understood (validated JSON), what was saved, and each LLM call (prompt version, model, attempts, latency, tokens, cost, errors, raw output). The bar above the chat shows the chat's total LLM cost.
- **Leads and tickets:** click the **list icon** in the sidebar, or open http://localhost:3000/admin/leads and http://localhost:3000/admin/tickets. Each row links back to its chat. On the Tickets page, **Mark resolved** closes a ticket: after that the bot stops adding to it, and a new problem of the same kind opens a new ticket.

The admin pages have no sign-in on purpose, so reviewers can open them; the hosted demo only holds test data that reviewers type in. A real deployment would put `/admin` and the decisions API behind sign-in.

## API

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/conversations?limit=50` | | Recent chats, newest first |
| POST | `/api/conversations` | `{ "phone": "9800000001" }` | The person's chat: 201 if new, 200 if it already existed |
| GET | `/api/conversations/:id` | | Contact + all messages |
| POST | `/api/conversations/:id/messages` | `{ "clientMessageId": "<uuid>", "text": "Hi" }` + optional header `x-openrouter-key` | `{ userMessage, botMessage, duplicate }`: 201 new, 200 if that `clientMessageId` was already handled |
| GET | `/api/llm/status` | | `{ model, serverKeyConfigured }` (never the key) |
| POST | `/api/llm/check-key` | header `x-openrouter-key` | `{ valid, ... }` from OpenRouter's key check |
| GET | `/api/conversations/:id/decisions` | | `{ decisions }`: per bot reply, intent, action, error, extracted details, effects and every LLM call |

Errors always look like `{ "error": { "code": "invalid_request", "message": "..." } }`, and every response has an `x-request-id` header that matches the server log.

## Seed data

`npm run db:seed` is safe to re-run; it resets the seeded contacts to this state and deletes their chats, leads and tickets (other phone numbers are left alone). Use these phone numbers to start chats:

| Phone | Who | State |
|---|---|---|
| +919800000001 | Aarav Sharma | Enrolled: Data Analytics, Cohort 12 |
| +919800000002 | Meera Iyer | Enrolled: Product Management, Cohort 8 |
| +919800000003 | Kabir Singh | Enrolled: Backend Engineering, Cohort 5 |
| +919800000004 | Riya Patel | Past visitor, interested in Data Analytics (name only) |
| +919800000005 | (unknown) | Past visitor, interested in Product Management (nothing collected) |
| +919800000006 | Rohan Gupta | Past visitor, interested in Backend Engineering (only current role missing) |
| +919800000007 | Neha Verma | Asked not to be contacted (never nudged) |

Any other phone number starts as a brand-new visitor.

## Checks

```bash
npm run lint
npm run typecheck
npm run test       # unit tests, no database needed
npm run test:db    # database tests; needs `docker compose up`, uses the frontdesk_test database
npm run eval       # real LLM calls (costs a little): scores the "understand" step on single messages
npm run eval:chat  # real LLM calls + test database: runs whole scripted conversations end to end
```

Both evals read `OPENROUTER_API_KEY` from `.env`, save results to `evals/results/`, and never run in CI. Compare models with `EVAL_MODELS="model-a,model-b" EVAL_RUNS=3 npm run eval`.

- **`npm run eval`** (25 cases, about $0.002 per run): does the model read single messages right (intent, program, details, issue category, no guessed pronouns in ticket summaries)?
- **`npm run eval:chat`** (15 chats, 39 turns, about $0.004 per run): whole conversations through the real chat service against the test database (rolled back, nothing kept). For each turn it checks the bot's action; at the end it checks the database (leads with their values, tickets, opt-out, nobody enrolled by the bot); it also checks that sign-up replies never say "enrolled" and that ticket replies quote the real ticket ID. Run a few chats with `EVAL_CHATS="opt-out,small-talk" npm run eval:chat`.

Latest results (default model): understand 100% (204/204 over 3 runs); conversations 15/15 chats, 39/39 turns.

CI: GitHub Actions (`.github/workflows/ci.yml`) runs install, lint, typecheck, unit tests, database tests (against a Postgres 18 service container) and `npm run build` on every pull request and every push to `main`.
