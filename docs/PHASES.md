# Project status

State on 16 December 2026. All ten stages are implemented.

| Stage | Contents |
| --- | --- |
| 1 Foundation | Workspace, database, one account, bootstrap, login, recovery |
| 2 Profile | Profile, five sections, preferences |
| 3 Resumes | Upload, checks, parsing, versions, preview, import |
| 4 Discovery | Six working kinds of source, four restricted platforms, pasted jobs, duplicates, filters |
| 5 Matching | Scores by rules, AI comparison, missing skills |
| 6 AI | AICredits with two endpoints, budget, prices, cache, nine workflows |
| 7 Applications | Tracker, transitions, history |
| 8 Automation | Form reading, answers, approval, sending, proof |
| 9 Gmail and calendar | Sign-in, sync, classification, interviews, calendar, reminders |
| 10 Production | Tests, deployment files, documentation |

## What was tested, and how

| Part | Tested with |
| --- | --- |
| Migrations, all modules, queue, security | A real PostgreSQL 16 |
| The whole app in a browser | The production builds, Chromium |
| Form automation | A stand-in for an employer's site, with eight kinds of behaviour |
| AICredits | A stand-in that answers in the documented format |
| Gmail | A stand-in for Google's API |
| Greenhouse, Lever, Ashby, Adzuna | Sample answers in the documented format |
| RSS, career pages | Real HTTP to a stand-in |
| Render build and start commands | A fresh copy of the repository on Linux, without Render |
| Vercel build command | The same, without Vercel |

## Not tested. Please check these yourself

1. **AICredits with a real key and model.** The catalogue was read: model IDs, prices and endpoints are there as the code expects. No paid request was sent, and no model has been verified. Use **Test connection**.
2. **Gmail with a real account.**
3. **Adzuna with a real key**, and live Lever and Ashby boards. For Greenhouse, the field names of a live board were compared with the code.
4. **The deployment** on Render and Vercel, including `render.yaml` against Render's own validation.
5. **Chromium on Render.** DEPLOYMENT.md, step 20, shows how to check.
6. **`prisma migrate deploy` with Prisma's own program.** The download was not possible where this was built. The same migrations were applied with the WebAssembly build of the same Prisma engine, and directly with PostgreSQL. The CI runs the real command.
7. **Windows.** The commands were written for PowerShell, but were run on Linux.
8. **Any real employer's form.** On purpose.

## Left out on purpose

- Automatic search and applications on LinkedIn, Naukri, Indeed and Wellfound (docs/AUTOMATION.md).
- Google Calendar. The specification calls it optional.
- Password recovery by email. The server command replaces it.
- Sending email. Gmail access is read-only.
