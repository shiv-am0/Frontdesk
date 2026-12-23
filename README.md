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

1. Click **New chat** and enter a phone number (any format: `98000 00001`, `+91-98000-00001`, `09800000001`). The bot identifies people by phone number, like WhatsApp.
2. Type a message and press Enter.
3. Click a chat in the left list to switch between people.

Until the AI arrives (Slice 3), the bot echoes your message back.

## API

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/conversations?limit=50` | | Recent chats, newest first |
| POST | `/api/conversations` | `{ "phone": "9800000001" }` | New chat (201) |
| GET | `/api/conversations/:id` | | Contact + all messages |
| POST | `/api/conversations/:id/messages` | `{ "clientMessageId": "<uuid>", "text": "Hi" }` | `{ userMessage, botMessage, duplicate }`: 201 new, 200 if that `clientMessageId` was already handled |

Errors always look like `{ "error": { "code": "invalid_request", "message": "..." } }`, and every response has an `x-request-id` header that matches the server log.

## Seed data

`npm run db:seed` is safe to re-run; it resets the seeded contacts to this state. Use these phone numbers to start chats:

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
```

CI: GitHub Actions (`.github/workflows/ci.yml`) runs install, lint, typecheck, unit tests, database tests (against a Postgres 18 service container) and `npm run build` on every pull request and every push to `main`.
