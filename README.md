# CareerPilot

A private web app that runs your job search: it finds jobs on permitted sources, scores them against your profile, prepares resumes, letters and form answers from your own facts, keeps the history of every application, and reads Gmail for replies.

It has one account, yours. It runs in the cloud on Vercel and Render, so your computer can be off.

## Start here

| I want to | Read |
| --- | --- |
| Get the accounts, keys and services ready | [SETUP_GUIDE.md](SETUP_GUIDE.md) |
| Run it on my computer | [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) |
| Put it online | [DEPLOYMENT.md](DEPLOYMENT.md) |

## What it does

- **Finds jobs** on Greenhouse, Lever and Ashby boards, Adzuna, RSS feeds and career pages with structured data. Jobs from LinkedIn, Naukri, Indeed and Wellfound are pasted in, because those sites are not searched automatically.
- **Scores them** by skills, experience, role, location and salary. Rules come first; AI adds a comparison and reasons.
- **Prepares applications** with a tailored resume, a cover letter and form answers. Claims that your profile does not support are rejected.
- **Applies** in manual, assisted or automatic mode, only on sites you allowed, and only counts an application as sent when the site confirms it.
- **Tracks** statuses, notes, evidence, interviews and deadlines, and updates them from Gmail when the evidence is strong.
- **Keeps AI spending** under a monthly budget in rupees.

## Built with

React, TypeScript, Vite, Tailwind CSS, shadcn/ui components, React Router, TanStack Query, Zustand, React Hook Form and Zod. NestJS, Prisma, PostgreSQL, LangGraph.js, the OpenAI SDK with AICredits, and Playwright. The queue is a PostgreSQL table. No Redis, no Docker, no object storage.

## Commands

```bash
npm install
npm run dev:backend      # http://localhost:3000
npm run dev:frontend     # http://localhost:5173
npm test                 # unit, integration, security and interface tests
npm run test:e2e         # the whole app in a browser, after npm run build
npm run lint
npm run typecheck
npm run build
npm run check:secrets
```

## Technical documentation

[Architecture](docs/ARCHITECTURE.md), [Database](docs/DATABASE.md), [API](docs/API.md), [Automation](docs/AUTOMATION.md), [Cost control](docs/COST_CONTROL.md), [Security](docs/SECURITY.md), [Project status](docs/PHASES.md), [Troubleshooting](docs/TROUBLESHOOTING.md)

[docs/PHASES.md](docs/PHASES.md) says what was tested, and what was not.
