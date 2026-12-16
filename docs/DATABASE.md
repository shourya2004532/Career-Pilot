# Database

PostgreSQL with Prisma 7. The schema is `backend/prisma/schema.prisma`; the migrations are in `backend/prisma/migrations`.

## Tables

| Area | Models |
| --- | --- |
| Account | `User`, `Session`, `LoginAttempt`, `AuditLog`, `AppConfig` |
| Profile | `Profile`, `Education`, `Experience`, `Skill`, `Project`, `Certification` |
| Resumes | `Resume`, `ResumeVersion` |
| Jobs | `JobPreference`, `JobSource`, `Job`, `JobMatch` |
| Applications | `Application`, `ApplicationHistory`, `ApplicationQuestion`, `ApplicationSubmissionAttempt`, `SavedAnswer`, `AutomationHostPermission` |
| Calendar and email | `Interview`, `CalendarEvent`, `EmailAccount`, `EmailEvent` |
| Work | `AutomationJob`, `AgentExecution`, `Notification`, `DataExport` |
| AI | `AIUsageRecord`, `AIModelPricing`, `UserBudget`, `AIResponseCache` |

Identifiers are UUIDs. Times are stored in UTC. Money is `Decimal`.

## Rules that the database enforces

| Rule | How |
| --- | --- |
| Only one user | Trigger `User_single_user`, with an advisory lock against simultaneous inserts |
| One application for each job | Unique `(userId, jobId)` |
| One open, verified or uncertain submission for each application | Partial unique index `ApplicationSubmissionAttempt_one_open` |
| One default resume | Partial unique index `Resume_one_default` |
| A job is stored once | Unique source id, normalized address, and fingerprint of company, title and place |
| An email is handled once | Unique `(emailAccountId, providerMessageId)` |
| A scheduled job exists once | Unique `idempotencyKey` |
| A skill is listed once | Unique `(profileId, normalizedName)` |
| Valid values | Checks on score, event times, budget and attempts |

The trigger, the partial indexes and the checks are in the second migration, `20261216000100_guards`, because Prisma's schema language cannot express them. **`prisma migrate dev` can propose to drop the partial indexes.** Remove such lines from a new migration.

`Session` stores hashes of refresh tokens. `EmailAccount` stores encrypted tokens. `EmailEvent` has no column for the message body.

## Commands

```bash
npm run prisma:deploy -w backend                     # apply migrations (production and development)
npm run prisma:migrate -w backend -- --name my_name  # create one (development only)
npm run prisma:generate -w backend                   # typed client
npm run prisma:validate -w backend
```

Never use `prisma db push`. It changes a database without a record of the change.

## Cleanup

A daily task deletes expired sessions and cache entries, login attempts after 30 days, finished tasks and read notifications after 60 days, workflow records after 90 days, exports after 7 days, and temporary files after a day.
