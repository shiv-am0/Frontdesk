# Deploying Frontdesk to Vercel + Neon

This guide puts the app online as a demo where reviewers bring their own OpenRouter key (BYOK). Both services have free plans that cover a demo. Facts below were checked against the Vercel and Neon docs on 2026-12-24. Dashboard labels change over time, so if a button is named slightly differently, look for the closest match.

**What you get:** `https://<your-project>.vercel.app` running the chat, the admin pages and the API, backed by a Neon Postgres database. Pushing to `main` redeploys automatically and applies new database migrations.

## How the pieces fit

| Piece | Where | Notes |
|---|---|---|
| Next.js app (pages + API routes) | Vercel (Hobby plan, Fluid compute) | Functions may run up to 300 s; the message route caps itself at 60 s |
| PostgreSQL 18 | Neon (Free plan), added through Vercel | Injects `DATABASE_URL` (pooled, for the app) and `DATABASE_URL_UNPOOLED` (direct, for migrations and seeding) |
| LLM | OpenRouter | **No server key on the demo.** Each visitor enters their own key in the UI |

The code already handles the serverless details:
- a small connection pool that closes idle connections before Vercel suspends an instance (`src/db/index.ts`);
- migrations over the direct connection (`drizzle.config.ts`);
- migrations only on production deploys (`npm run vercel:build`).

## 0. Before you start

- [ ] The code is on GitHub (`shiv-am0/Frontdesk`), with `main` up to date.
- [ ] Locally, `npm run lint && npm run typecheck && npm run test && npm run build` pass.
- [ ] An OpenRouter key to test the live site with ([openrouter.ai/keys](https://openrouter.ai/keys)). Setting a credit limit on it, e.g. $1, is a good safety cap.

## 1. Create a Vercel account

1. Go to https://vercel.com/signup and choose **Continue with GitHub**.
2. Pick the **Hobby** plan. It's free, for personal and non-commercial use.
3. Allow Vercel's GitHub app access to the `Frontdesk` repository. Granting only that repository is enough.

## 2. Import the project and deploy once

1. In the Vercel dashboard: **Add New… → Project**, then **Import** `shiv-am0/Frontdesk`.
2. On the configure screen:
   - **Framework Preset:** Next.js (detected automatically).
   - **Root Directory:** `./`
   - Leave the build and install commands at their defaults for now.
   - **Environment Variables:** add none yet. In particular, don't add `OPENROUTER_API_KEY`.
3. Click **Deploy**.

**Expected:** the build succeeds and you get a URL. The site opens, but `https://<your-project>.vercel.app/api/health` returns `{"status":"error","db":"unreachable"}`, because there is no database yet. That's fine.

> Why deploy before adding the database? The real build command (step 4) runs migrations, which need the database. A plain first deploy creates the project, so the database has something to attach to.

## 3. Add the Neon database

1. Open the project in Vercel, then the **Storage** tab, then **Create Database** (or **Marketplace → Neon**).
2. Choose **Neon** (Serverless Postgres).
   - Pick **Create New Neon Account**. Neon is then managed and billed through Vercel, and the **Free** plan is $0.
   - Pick a **region** close to where your Vercel functions run (shown under Settings → Functions; usually a US East region by default). Same region keeps each query fast.
3. Name the database, e.g. `frontdesk`.
4. **Connect it to the project** for the **Production** and **Preview** environments. Development is optional.

**Expected:** under **Settings → Environment Variables**, the project now has (values hidden):
- `DATABASE_URL`: the pooled connection (its host contains `-pooler`). The app uses this.
- `DATABASE_URL_UNPOOLED`: the direct connection, for migrations and seeding.
- Several `PG*` / `POSTGRES_*` variables. The app ignores them.

Neon creates Postgres 18 by default, the same as local development.

## 4. Set the build command and the remaining settings

In **Settings → Build and Deployment** (sometimes called "Build & Development Settings"):

| Setting | Value | Why |
|---|---|---|
| Build Command (turn on **Override**) | `npm run vercel:build` | On **production** deploys it runs `drizzle-kit migrate` over the direct URL, then `next build`. On preview deploys it only builds, so a pull request can't change the shared database. A failed migration fails the deploy, so the old version keeps running |
| Install Command | default (`npm install`) | devDependencies are installed during the build, which `drizzle-kit` needs |
| Node.js Version | default (26.x) is fine | `package.json` allows Node 24+; local development uses 26 and CI tests on 24 |

In **Settings → Environment Variables**:

| Name | Value | Environments |
|---|---|---|
| `OPENROUTER_API_KEY` | **don't add it** | With no server key, every visitor must use their own key (BYOK). If you add one, all visitors spend your credits |
| `OPENROUTER_MODEL` | optional; leave unset to use the default (`deepseek/deepseek-v4.1-flash-1214`) | A different model must accept OpenRouter's `reasoning` parameter and allow turning it off (see `docs/decisions.md`) |

## 5. Redeploy (this creates the tables)

1. **Deployments** tab → the latest deployment → **⋯ → Redeploy**.
2. Open the build log. Before `next build` you should see:
   ```
   > frontdesk@0.1.0 db:migrate
   > drizzle-kit migrate
   [✓] migrations applied successfully!
   ```

**Expected:** `https://<your-project>.vercel.app/api/health` now returns `{"status":"ok","db":"ok","version":"<commit>"}`. `version` is the deployed commit.

## 6. Seed the demo data (once, from your laptop)

The seed adds the 3 programs and the 8 test people the README's walkthrough uses: enrolled learners, past visitors, and someone who opted out. Without it, the bot has no programs to offer.

1. **Copy the direct connection string.** Either:
   - **Vercel:** Storage → your database → the connection details or `.env.local` tab. Copy the value of `DATABASE_URL_UNPOOLED`.
   - **Neon console:** your project → **Connect**, with **Connection pooling turned off**. The host must **not** contain `-pooler`.

   It contains a password: **never commit it, paste it into an issue or chat, or save it in a tracked file.**
2. From the project folder on your laptop, paste it into a shell variable without echoing it:
   ```bash
   read -rs DIRECT_URL
   ```
   Paste, then press Enter. Nothing is shown.
3. Run the seed against production. Variables set on the command line take precedence over your local `.env`:
   ```bash
   DATABASE_URL="$DIRECT_URL" DATABASE_URL_UNPOOLED="$DIRECT_URL" npm run db:seed
   ```
   **Expected:** `Seeded 3 programs and 8 contacts.`
4. Forget the secret:
   ```bash
   unset DIRECT_URL
   ```

Re-running the seed later is safe. It resets the 8 test people to their starting state and deletes their chats, leads, tickets and nudges, which is handy before sending the link to reviewers. Data typed by other phone numbers is kept.

## 7. Check the live site

Open `https://<your-project>.vercel.app` in a private window, as a reviewer would:

- [ ] An amber banner says **"Add your OpenRouter API key so the bot can reply."** (This proves no server key is set.)
- [ ] The **key icon** → paste your key → saved. A made-up key is rejected and not saved.
- [ ] **New chat** `9800000006` (Rohan) → "I'm interested in backend engineering" → asks only for his role → reply with a role → **"You're signed up…"**, and the header shows **Signed up · Backend Engineering**.
- [ ] **New chat** `9800000001` (Aarav, enrolled) → "I can't log in, the OTP never comes" → a reply with **TKT-…**.
- [ ] The **bug icon** in the chat header shows each reply's decision, model, latency and cost.
- [ ] The **list icon** → **Leads** shows Rohan; **Tickets** shows Aarav's ticket, with **Mark resolved**.
- [ ] `/api/health` → `"status":"ok"`.

If all of these pass, put the URL at the top of `README.md` and the demo is ready to share. **Before sending it**, consider re-running the seed (step 6) so reviewers start clean.

## 8. Day-to-day

- **Deploys:**
  - Every push to `main` deploys to production and applies new migrations.
  - Pull requests get preview URLs. Previews share the production database but never migrate it. A preview of a PR that adds a migration can therefore fail until it is merged.
  - For a database per preview, link Neon with its Preview Branching option instead.
- **Logs:** Vercel → project → **Logs**. Each chat message logs one `chat.turn` JSON line with ids, intent, action, model, latency and cost, and never message text or keys.
- **Rolling back:** Deployments → an older deployment → **Promote to Production**. This rolls back code only. Migrations only add or relax rules, and they aren't reversed.

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Build fails at `drizzle-kit migrate` with `DATABASE_URL is not set` | The database isn't connected to the **Production** environment | Step 3.4, then redeploy |
| Build fails at migrate with a connection or SSL error | Neon is suspended or unreachable, or the URL is wrong | Redeploy (Neon wakes up in well under a second). Check that the Neon project isn't over its free compute hours |
| `/api/health` returns `db: unreachable` after a good build | Same as above, or the env var was changed without redeploying | Env var changes apply to **new** deployments: redeploy |
| Every reply says "no OpenRouter API key is set" | Expected on the demo until a key is saved in the browser | Key icon → paste a key |
| "The OpenRouter API key was rejected" / "out of credits" | The visitor's key is wrong or empty | Use another key, or top up |
| The first message after a quiet period is slow | The free Neon database sleeps after 5 min idle; the first query wakes it | Nothing to do; it's normal on the free plan |
| Bot replies "Sorry, I couldn't process that" now and then | An LLM provider hiccup | Open the bug icon on that reply to see the error code; resend the message |
| Lists show nobody / the bot offers no programs | The seed wasn't run | Step 6 |

## 10. Costs and limits (2026-12-24)

- **Vercel Hobby:** $0, personal or non-commercial use. Functions up to 300 s.
- **Neon Free:** $0. 100 compute-hours a month per project (about 400 hours at the smallest size), 1 GB storage per project, sleeps after 5 minutes idle. A demo uses a small fraction of this.
- **OpenRouter:** paid by each visitor's own key. One chat message costs about $0.0001–0.0003 with the default model.

## Security notes for a public demo

- **No server key:** the demo can't spend your OpenRouter credits.
- **The admin pages (`/admin/*`) and the decisions API have no sign-in, on purpose,** so reviewers can see everything. Anyone with the link can read what was typed into the demo and resolve tickets. Only use test data. A real deployment would put `/admin` and `/api/conversations/*/decisions` behind sign-in.
- **The database URLs are secrets:** they live only in Vercel's encrypted environment variables and, for one command, in your shell (step 6).
