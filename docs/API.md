# API

All routes start with `/api`. Bodies and answers are JSON, except files. Login uses two HTTP-only cookies: `cp_access` (15 minutes) and `cp_refresh` (30 days, sent only to `/api/auth`).

Errors always have this form. `fields` and `reasons` appear when they help:

```json
{ "code": "VALIDATION_FAILED", "message": "Some fields are not valid.", "fields": [{ "path": "title", "message": "Required" }] }
```

Lists with pages take `page` and `pageSize` and answer `{ items, total, page, pageSize }`. Routes that start background work answer `{ taskId }`; follow it with `GET /tasks/:id`.

## Public

| Route | Purpose |
| --- | --- |
| `GET /health` | `200` when the database and the storage work, otherwise `503` |
| `POST /auth/login` | `{ email, password }` |
| `POST /auth/refresh` | New cookies for a valid refresh cookie |
| `POST /auth/logout` | Ends the session |
| `POST /auth/register` | Always `403` |
| `POST /auth/bootstrap` | Once, with the header `X-Bootstrap-Secret`. Afterwards always `403` |

## Private

| Route | Purpose |
| --- | --- |
| `GET`, `PATCH /auth/me` | Account, time zone |
| `POST /auth/password` | Change the password, end other sessions |
| `GET /dashboard` | Everything on the dashboard |
| `GET`, `PATCH /profile` | Profile with all sections |
| `POST /profile/:section`, `PATCH`, `DELETE /profile/:section/:id` | `education`, `experience`, `skills`, `projects`, `certifications` |
| `GET`, `PATCH /preferences` | Search, weights, limits, schedule, notifications |
| `PUT /preferences/automation-mode` | `{ mode, confirmAutomatic }` |
| `GET`, `POST /preferences/hosts`, `DELETE /preferences/hosts/:id` | Sites where automation is allowed |
| `GET`, `POST /preferences/answers`, `DELETE /preferences/answers/:id` | Saved answers |
| `GET`, `POST /resumes` | List; upload (`multipart/form-data`: `file`, optional `resumeId`, `name`) |
| `PATCH`, `DELETE /resumes/:id` | Rename, make default, delete |
| `POST /resumes/tailor` | `{ jobId }`, starts a task |
| `GET /resumes/versions/:id` | Details and parsed data |
| `GET /resumes/versions/:id/file` | The file. `?download=true` to save it |
| `POST /resumes/versions/:id/analyze`, `/import` | Read again; add to the profile |
| `GET`, `POST /job-sources`, `PATCH`, `DELETE /job-sources/:id` | Sources and the kinds that exist |
| `POST /job-sources/:id/test` | Ask the source now, store nothing |
| `GET /jobs` | Filters: `search`, `location`, `workMode`, `employmentType`, `source`, `minScore`, `status`, `saved`, `sort` |
| `POST /jobs` | Add a pasted job |
| `GET /jobs/:id`, `PATCH /jobs/:id/status` | Details with the match; dismiss or bring back |
| `POST /jobs/discover`, `POST /jobs/rematch` | Search now; score again |
| `GET`, `POST /applications` | List; track a job |
| `GET`, `PATCH`, `DELETE /applications/:id` | Details; notes, letter, resume; remove |
| `POST /applications/:id/status` | `{ status, note, correction }` |
| `POST /applications/:id/prepare` | Starts a task |
| `PUT /applications/:id/answers` | `{ answers: [{ id, answer, remember }] }` |
| `POST /applications/:id/run` | `{ action: "fill" or "submit", confirmed }`. `409` with `reasons` when it is not allowed |
| `POST /applications/:id/attempts/:attemptId/resolve` | `{ submitted, note }` for an uncertain attempt |
| `GET /applications/:id/attempts/:attemptId/screenshot` | PNG |
| `GET`, `POST /calendar/events`, `GET`, `PATCH`, `DELETE /calendar/events/:id` | Events. The list needs `from` and `to` |
| `GET /email/accounts` | Connection state |
| `POST /email/gmail/connect`, `GET /email/gmail/callback` | Google sign-in |
| `POST /email/accounts/:id/sync`, `/disconnect` | Sync now; delete the access |
| `GET /email/events`, `POST /email/events/:id/correct`, `/ignore` | Messages and decisions |
| `GET /notifications`, `POST /notifications/read-all`, `POST /notifications/:id/read` | Notifications |
| `GET /ai/status`, `GET /ai/usage`, `GET /ai/models` | Spending; requests; usable models |
| `PUT /ai/budget`, `PUT /ai/prices`, `POST /ai/test` | Budget; price by hand; one real request |
| `GET /tasks`, `GET /tasks/:id`, `POST /tasks/:id/cancel`, `/retry` | Background work |
| `GET /executions` | Workflow runs with their steps |
| `GET`, `POST /data/exports`, `GET /data/exports/:id/file` | Export |
| `POST /data/delete-job-search` | `{ password }` |
| `GET /health/details` | Which integrations are set up |
