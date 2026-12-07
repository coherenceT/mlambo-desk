# Mlambo Desk

A client support product in two halves: a **public help centre** where customers read guides, open
tickets and track them by reference, and an **agent workspace** where the team works the queue,
answers against SLA clocks, writes internal notes and reads the reports.

Fourth build in the Mlambo I.T. Solutions product set, after Business OS, Mlambo Enterprise and
Mlambo Talent.

- **Runtime** — Cloudflare Worker (TypeScript) serving the API and the built SPA.
- **Data** — Cloudflare D1 (SQLite) with SQL migrations and fictional seed data.
- **Front end** — React 19 + TypeScript + Vite, hand-written CSS.
- **Tests** — Vitest against the real Worker handler, with the SQLite D1 stand-in.

No third-party services are used: no email provider, no chat widget, no uptime monitor. Every
client, ticket and agent in the seed data is fictional.

## Run it

```bash
npm install

# first time: create and seed the local D1 database
npx wrangler d1 execute mlambo-desk --local --file=./migrations/0001_schema.sql
npx wrangler d1 execute mlambo-desk --local --file=./migrations/0002_seed.sql

npm run build     # typecheck + build the SPA into web/dist
npm run worker    # wrangler dev on http://127.0.0.1:8789
```

`npm run dev` runs the Vite dev server on `:5175` with `/api` proxied to the Worker on `:8789`.

Demo staff accounts (fictional):

| Email | Role | Password |
| --- | --- | --- |
| `admin@mlambo.example.com` | Admin | `Desk2026!` |
| `sipho@mlambo.example.com` | Agent | `Desk2026!` |
| `lebo@mlambo.example.com` | Agent | `Desk2026!` |

The public help centre is at `/`, ticket intake at `/#/new`, tracking at `/#/track`, and the agent
workspace at `/#/staff`.

## The rules the server enforces

**SLA clocks.** Each ticket copies its first-response and resolution due dates from the
`sla_policies` row for its priority at creation — urgent is 15 minutes and two hours, high is one
hour and eight hours, normal four hours and one day, low eight hours and two days. Changing a
policy never rewrites tickets that already exist. Whether a clock was met is computed when the
ticket is read, so an overdue ticket cannot be hidden behind a stale flag.

**First response.** Only a customer-visible agent reply counts. An internal note is not an answer,
so it leaves the first-response clock running — that distinction is what makes the SLA report mean
anything.

**Transitions.** `new → open → pending → resolved → closed`, with `open` and `pending` able to
resolve or close, `resolved` able to reopen or close, and `closed` able to reopen. Anything else is
a `422`, for example moving a `new` ticket straight to `resolved`, which would hide the fact that
nobody ever replied. Resolving stamps `resolved_at`, closing stamps `closed_at`, and reopening
clears both.

**Customer replies** reopen a `pending` or `resolved` ticket and are refused (`409`) on a closed
one.

**Roles.** Agents work tickets and may claim one for themselves; only an Admin may assign a ticket
to another agent, publish or edit help-centre articles, or read the audit log.

**Ticket visibility.** A customer tracks a ticket with its reference *and* the email address on it.
The public view never includes internal notes — they are filtered in SQL, not in the client.

**Priority changes** restart the clocks from the ticket's creation time, because a re-graded ticket
is judged against the policy it now carries.

## API

| Area | Routes |
| --- | --- |
| Auth | `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| Public | `GET /api/public/kb`, `GET /api/public/kb/:slug`, `POST /api/public/tickets`, `GET /api/public/tickets/:reference?email=`, `POST /api/public/tickets/:reference/reply` |
| Queue | `GET /api/tickets`, `GET /api/tickets/:id`, `PATCH /api/tickets/:id`, `POST /api/tickets/:id/messages` |
| Knowledge | `GET /api/kb`, `POST /api/kb`, `PATCH /api/kb/:id` |
| Insight | `GET /api/dashboard`, `GET /api/reports`, `GET /api/meta`, `GET /api/events`, `GET /api/health` |

## Tests

```bash
npm test
```

25 integration tests drive the Worker's real `fetch` handler against an in-memory SQLite database
built from the same migrations, covering authentication, public intake and validation, ticket
visibility, SLA stamping and breach detection, transition refusals, assignment permissions, the
closed-ticket reply guard, knowledge-base publishing, the reports and the dashboard.

## Deploy

```bash
npx wrangler d1 create mlambo-desk      # once; paste the id into wrangler.jsonc
npx wrangler d1 migrations apply mlambo-desk --remote
npm run build && npx wrangler deploy
```

The Worker serves the SPA from `env.ASSETS` and the API from `/api/*`; both run on the same origin,
so there is no CORS configuration and no separate front-end host.
