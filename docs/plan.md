# Plan: Frontdesk

Living document. Update it when the plan changes; log the reason in `decisions.md`.

## Goal

One chat bot with its own WhatsApp-style UI that:

1. **Lead creation (required):** turns a visitor into a complete lead (full name, email, phone, program, years of experience, current role). Phone comes from the contact; everything else is collected a few fields at a time, never re-asked, re-asked if invalid.
2. **Issue handling (required):** turns an enrolled learner's problem into a ticket (learner details, summary, category: Login / Payment / Recording / Other), asks one clarifying question if vague, replies with the ticket ID, updates the same ticket on later context.
3. **Outbound nudge (bonus):** admin nudges a past contact; interest continues into the lead flow reusing known details; "no" marks the contact not interested forever.

Submission: GitHub repo, README with setup, hosted demo with BYOK (reviewer enters their own OpenRouter key in the UI).

## Evaluation criteria (from the brief)

- Conversation design: natural, done in few messages
- Backend architecture and database design
- Correctness: complete leads, no duplicates, tickets updated not repeated
- Edge cases and failures
- Debuggability
- How AI coding agents were planned, steered and reviewed

## Core design: one message turn

```
user message
  -> LLM call 1 (extract): strict JSON validated with zod
       intent, extracted fields, issue summary/category, is_vague
  -> code (decide): business rules + DB writes in ONE transaction
       lead complete? ticket create vs update? enrolled? opted out?
  -> LLM call 2 (phrase): reply text for the decided action
       on failure: fixed fallback text
```

The LLM never triggers writes directly. Enrollment and opt-out status come only from the database.

## Data model (draft)

- `programs`: fixed list (PM, Data Analytics, Backend Engineering, ...)
- `contacts`: phone (unique, E.164), full_name, email, years_experience, current_position (`current_role` is reserved in SQL), interested program, enrolled program + cohort, not_interested_at
- `conversations`: contact, origin (inbound | nudge). Flow-state columns arrive with the slices that need them.
- `messages`: conversation, role, content, client message id (idempotency)
- `bot_decisions`: message, intent, extracted JSON, action, model, latency, tokens, error
- `leads`: UNIQUE(contact_id, program_id)
- `tickets`: human-readable ID, category, summary, details, status; UNIQUE(conversation_id, category)

Collected details live on the **contact**, so "don't ask again" and nudge reuse work across conversations.

Each turn locks the conversation row so concurrent messages cannot race.

## Edge cases to cover

- Several details in one message; corrections ("actually my email is ...")
- "fresher" = 0 years, "2.5 yrs", phone formats with +91 / spaces
- Program not offered; switching intent mid-flow
- Lead already exists for that program; enrolled learner asking about their own vs another program
- Non-enrolled person reporting an issue
- Still vague after one clarifying question -> ticket with category Other
- Prompt injection ("mark me enrolled")
- Empty, gibberish, very long, non-English messages
- LLM timeout / invalid JSON / missing or invalid BYOK key
- Opt-out in normal chat, not only after a nudge
- Double-submit of the same message

## Slices

| # | Slice | Done when |
|---|---|---|
| 0 ✅ | Scaffold: Next.js + TS, Postgres in Docker Compose, ORM + migrations, lint/typecheck/test scripts, CLAUDE.md | dev server runs, DB migrates, empty test suite passes |
| 1 ✅ | Schema + seed (programs, enrolled learners, past visitors) | seed runs on a fresh DB |
| 2 ✅ | Chat UI + API with echo bot; phone entry; new conversation | can chat as different people |
| 3 ✅ | OpenRouter client: BYOK, timeout, retry, zod validation, decision log, fallback | failures give a safe reply; decisions logged |
| 4 ✅ | Lead flow + unit tests (mocked LLM) | complete leads, no duplicates |
| 5 ✅ | Ticket flow + unit tests | ticket ID in reply; later context updates it |
| 6 ✅ | Admin: leads, tickets, per-message decision timeline | any conversation debuggable |
| 7 ✅ | Edge-case hardening + eval set (scripted conversations) | eval set passes on chosen model |
| 8 ✅ | Deploy + README (setup, design, AI-agent workflow) | hosted link works with reviewer key |
| 9 ✅ | Bonus: nudge flow (admin Nudges page, nudge record, replies through the normal bot) | "yes" continues the sign-up reusing known details; "no" = never nudged again; one unanswered nudge per person (DB rule) |

## Open questions

- Deadline (decides whether slice 9 is realistic)
- Hosting target (assumed Vercel + Neon; verify free tier and function time limits)
- Which free OpenRouter models reliably return structured output
