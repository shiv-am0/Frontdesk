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
npm run dev
```

Open http://localhost:3000. Health check: http://localhost:3000/api/health

## Checks

```bash
npm run lint
npm run typecheck
npm run test
```
