# Local development

This guide runs CareerPilot on your own Windows computer, to try it or to change it. It is completely separate from the version on Render and Vercel:

| | Local development | Production |
| --- | --- | --- |
| Runs on | Your computer, while the two terminals are open | Render and Vercel, always |
| Address | http://localhost:5173 | Your Vercel address |
| Database | A separate hosted development database | Render PostgreSQL |
| Files | The folder `backend\data` | The Render disk |
| Settings | `backend\.env` | The Environment page on Render |

Closing your laptop stops the local version only.

**Two rules.** Never put production values into `backend\.env`. Never use the production database here: the tests delete everything in the database they are given.

You do not need Docker, Ollama or a local PostgreSQL.

---

## 1. Required software

Install Node.js 22 or 24, Git and VS Code, as in SETUP_GUIDE.md, part A. Check it in PowerShell:

```powershell
node --version
git --version
```

## 2. Get the code

```powershell
cd $HOME
git clone https://github.com/YOUR-NAME/careerpilot.git
cd careerpilot
```

All commands below are run in this folder unless a step says otherwise.

## 3. Install the dependencies

```powershell
npm install
npx playwright install chromium
```

The second line downloads the browser that form automation and the browser tests use. It is stored in your user profile, not in the project.

## 4. How the project is organised

It is an npm *workspace*: one repository with two packages and one `node_modules` folder.

```text
careerpilot/
  package.json        commands for both packages
  backend/            API, worker and scheduler (NestJS, Prisma)
    prisma/           database schema and migrations
    src/              one folder per feature
    test/             unit, integration and security tests
  frontend/           the web app (React, Vite)
    src/  e2e/
  docs/               technical documentation
```

`-w backend` or `-w frontend` at the end of an npm command runs it in that package.

## 5. Create the local settings file

```powershell
Copy-Item backend\.env.example backend\.env
code backend\.env
```

Create four random values, one command for each, and paste them in:

```powershell
npm run secret -w backend     # JWT_SECRET
npm run secret -w backend     # JWT_REFRESH_SECRET
npm run secret -w backend     # TOKEN_ENCRYPTION_KEY
npm run secret -w backend     # BOOTSTRAP_SECRET
```

The frontend needs no settings file. Vite forwards `/api` to the backend, just as Vercel does in production.

## 6. Connect a development database

You need a PostgreSQL database that you can lose without regret. Any hosted one works, for example:

- a second, free Render database: **New**, **Postgres**, plan **Free**. It expires after 30 days, which is fine for development. Use its **External Database URL**, because your computer is outside Render, and add `?sslmode=require` to the end;
- a free database from another PostgreSQL host, with the connection address it gives you.

Put the address into `backend\.env`:

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST/careerpilot_dev?sslmode=require
```

For the tests, create a **second** database whose name contains `test`. They empty it every time, and refuse to run on a database with another name. On the same server, connect with any PostgreSQL tool and run `CREATE DATABASE careerpilot_test;`. Then:

```env
TEST_DATABASE_URL=postgresql://USER:PASSWORD@HOST/careerpilot_test?sslmode=require
```

## 7. Create the tables

```powershell
npm run prisma:deploy -w backend
```

This applies the migrations in `backend/prisma/migrations`, exactly as production does.

**When you change the schema,** edit `backend/prisma/schema.prisma` and create a new migration:

```powershell
npm run prisma:migrate -w backend -- --name describe_the_change
```

If this says that the user may not create databases, create one more empty database and set its address as `SHADOW_DATABASE_URL`.

Read the SQL it creates before you commit it. Prisma does not know about two partial unique indexes that CareerPilot adds by hand, and may suggest removing them. Delete any line that drops `ApplicationSubmissionAttempt_one_open` or `Resume_one_default`. [docs/DATABASE.md](docs/DATABASE.md) explains why. Never use `prisma db push`.

## 8. Generate the Prisma client

```powershell
npm run prisma:generate -w backend
```

This writes the typed database code to `backend/src/generated`. Repeat it after each change to the schema, and after a fresh `git clone`.

## 9. Configure AICredits (optional)

Without this, CareerPilot scores jobs by rules and writes letters from your profile. To use AI, create a separate development key with a small budget (SETUP_GUIDE.md, part C) and set:

```env
AICREDITS_API_KEY=your-development-key
AICREDITS_MODEL=the-model-you-tested
```

Restart the backend, then use **Test connection** on the AI activity page. The automated tests never call AICredits: they use a stand-in.

## 10. File storage

Leave `UPLOAD_STORAGE_PATH` empty. Files are then stored in `backend\data`, which Git ignores. To start again with no files, stop the backend and delete that folder.

## 11. Create the development account

Start the backend first (step 12). Then, in another terminal:

```powershell
$secret = Read-Host "BOOTSTRAP_SECRET from backend\.env"
$body = @{ email = "dev@example.com"; password = "a development password"; fullName = "Dev User" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/auth/bootstrap" -Headers @{ "X-Bootstrap-Secret" = $secret } -ContentType "application/json" -Body $body
```

Or without the secret:

```powershell
npm run build -w backend
npm run admin -w backend -- create-account
```

This works once per database. `npm run admin -w backend -- reset-password` sets a new password.

## 12. Start the backend

**Terminal 1:**

```powershell
npm run dev:backend
```

Wait for `CareerPilot API is listening on port 3000`. The worker and the scheduler run in the same process. The backend restarts when you save a file.

## 13. Start the frontend

**Terminal 2** (in VS Code: Terminal, New Terminal):

```powershell
npm run dev:frontend
```

| Address | What it is |
| --- | --- |
| http://localhost:5173 | The app. Open this one |
| http://localhost:3000/api/health | The backend's health check |

Use `localhost`, not `127.0.0.1`: the backend accepts changes only from the address in `FRONTEND_URL`. Stop either part with Ctrl+C.

**Gmail locally.** Create an OAuth client with the redirect address `http://localhost:5173/api/email/gmail/callback`, and set the three `GOOGLE_` values in `backend\.env` (SETUP_GUIDE.md, part H).

## 14. Run the tests

```powershell
npm test                             # backend and frontend
npm run test:unit -w backend         # only the fast ones, without a database
npm run test:integration -w backend  # needs TEST_DATABASE_URL
```

The browser tests run the whole app against stand-ins for the AI and an employer's site. They never send a real application:

```powershell
npm run build
npm run test:e2e
```

The tests take longer with a hosted database than with one nearby.

## 15. Lint and type checks

```powershell
npm run lint
npm run typecheck
npm run check:secrets
```

Run `npm run prisma:generate -w backend` first if the generated client does not exist yet.

## 16. Build for production

```powershell
npm run build                  # both packages
npm run start -w backend       # runs the built backend with backend\.env
npm run preview -w frontend    # serves the built frontend on http://localhost:4173
```

For `preview`, add its address to `FRONTEND_URL` in `backend\.env`: `FRONTEND_URL=http://localhost:5173,http://localhost:4173`.

## 17. Common errors

| Message | Cause and fix |
| --- | --- |
| `Invalid configuration:` and a list | A value in `backend\.env` is missing or wrong. The list names each one. |
| `Cannot find module '../generated/prisma/client.js'` | Run `npm run prisma:generate -w backend`. |
| `Can't reach database server` | Check `DATABASE_URL`. From your computer you need the **external** address, and the host may need your IP address on its allow list. |
| `self-signed certificate` or `unable to verify` | The development host uses its own certificate. Replace `sslmode=require` with `uselibpqcompat=true&sslmode=require`, in development only. |
| `The table ... does not exist` | Run `npm run prisma:deploy -w backend`. |
| `This request did not come from the CareerPilot site` | Open the app on the address in `FRONTEND_URL`, usually http://localhost:5173. |
| `EADDRINUSE ... 3000` or `Port 5173 is already in use` | Another copy runs. Close its terminal, or find it: `Get-NetTCPConnection -LocalPort 3000 \| Select-Object OwningProcess`, then `Stop-Process -Id NUMBER`. |
| `Account creation is not available` | The account exists already, or `BOOTSTRAP_SECRET` is empty. Use `reset-password`. |
| `Executable doesn't exist` (Playwright) | Run `npx playwright install chromium`. |
| `TEST_DATABASE_URL must point to a database with "test" in its name` | A safety check. Create a separate test database. |
| `running scripts is disabled on this system` | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| `EPERM` during `npm install` | A running backend or an antivirus program locks a file. Stop both terminals and try again. |

More in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).
