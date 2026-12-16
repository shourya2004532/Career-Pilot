# Architecture

A modular monolith: one NestJS process that serves the API, runs the worker and runs the scheduler. The React app is separate and is served by Vercel.

## Modules (`backend/src`)

| Folder | Responsibility |
| --- | --- |
| `common` | Configuration, errors, encryption, safe HTTP, time zones, audit log, health |
| `prisma`, `storage` | Database connection; files behind `StorageService` |
| `auth`, `users` | The one account, login, sessions |
| `profiles`, `preferences` | Facts about the user; what to look for and what may be automated |
| `resumes` | Upload, validation, text extraction, parsing, fact check, tailoring, PDF |
| `job-sources` | One adapter for each kind of source |
| `jobs` | Storing jobs once, discovery, search and filters |
| `matching` | Skill lexicon, scoring, AI comparison |
| `applications` | Tracker, status changes, preparation, submission, follow-ups |
| `automation` | Browser, form reading and filling, permission rules, restricted platforms |
| `email` | Gmail connection, sync, classification, interviews |
| `calendar`, `notifications`, `analytics`, `data-management` | As named |
| `ai` | Every AI request: provider, budget, price, cache, validation |
| `langgraph` | Runs workflows and records each step |
| `queue` | Job table, worker, scheduler, cleanup |

Controllers validate input with a Zod schema and call one service method. Rules that matter most are pure functions without any dependency, so they can be tested alone: `matching/scoring.ts`, `automation/permission.ts`, `automation/questions.ts`, `applications/status.ts`, `email/email-rules.ts`, `email/interview-rules.ts`, `resumes/fact-check.ts`.

## Requests

1. The browser calls `/api/...` on the Vercel address. `vercel.json` forwards it to Render. Page and API share one address, so cookies are first-party.
2. Guards run in this order: rate limit, request origin, login. Every route is private unless it is marked `@Public()`.
3. Services receive the user's id from the verified session and use it in every query.

## Background work

`AutomationJob` is the queue.

- **Claiming:** one `UPDATE ... FOR UPDATE SKIP LOCKED` takes the next job, so several workers never take the same one.
- **Lease:** a worker holds a job for 90 seconds and renews it every 20. If the process dies, the lease ends, and another worker takes the job.
- **Retries:** 30 seconds, 2 minutes, 8 minutes and so on, up to an hour, with random variation and a limit for each job. A `PermanentJobError` stops at once.
- **Waiting:** a job can be parked without using an attempt, for example until there is AI budget.
- **Idempotency:** scheduled jobs have a key made of their type and time slot. A second scheduler or a restart cannot create them twice. For work on one item, an open job is reused.
- **Shutdown:** the worker stops claiming, gives running jobs back to the queue, and waits up to 20 seconds.

Timers only decide when to look at the table. Nothing that matters exists only in memory.

The scheduler runs each minute: discovery, Gmail sync, follow-ups, cleanup and reminders.

## Workflows

All are LangGraph graphs with typed state. `WorkflowRunner` validates input and output, records the steps in `AgentExecution`, links AI usage to the run, and passes on cancellation.

| Workflow | Steps |
| --- | --- |
| Job discovery | criteria, fetch, filter, store, queue matching |
| Job matching | profile, score by rules and save, compare with AI, notify |
| Resume analysis | extract text, rules, AI, save |
| Resume tailoring | load, choose with AI, check facts, render and save |
| Application preparation | eligibility, profile, resume, read form, classify questions, letter, answers, validate, save, continue or ask |
| Application automation | permission, fill, submit, verify, update |
| Email classification | rules, AI if unsure, match application, decide |
| Interview extraction | invitation or text, AI if nothing found, calendar |
| Follow-up suggestions | find due, draft, suggest |

Waiting for the user is a state in the database (`PENDING_REVIEW`), not a paused graph. A LangGraph checkpointer is therefore not needed.

**Without AI** every workflow still finishes. AI steps are skipped when no key is set and fall back to rules when a request fails.

## Moving the worker to its own service

`dist/worker.js` starts the same modules without the HTTP server. Set `WORKER_ENABLED=false` and `SCHEDULER_ENABLED=false` on the web service.

One thing must be solved first: a Render disk belongs to one service. Both parts read and write files (the API for uploads and previews, the worker for parsing, tailoring and form uploads). Implement `StorageService` in a way that both can reach, or let the worker fetch files through the API. Nothing outside `storage/` has to change.

## Multi-user later

Every table that holds personal data has a `userId`, every query uses it, and tests check it with a second user. Still missing on purpose: registration, email verification, roles, plans, and limits for each user. `AppConfig.appMode` controls the database trigger that allows only one user.

## Frontend

Each page is loaded on its own. Server data lives in TanStack Query; `useAction` refreshes what a change affects; `useBackgroundTask` follows a queued task. Zustand keeps two view choices. Nothing about the login is readable by scripts. Job and application rows are drawn as strips with a coloured edge, after the paper strips in air traffic control.
