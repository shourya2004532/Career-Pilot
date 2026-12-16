# Setup guide

This guide prepares everything CareerPilot needs: accounts, keys, the database, the disk and Gmail access. Work through it once, from top to bottom. Then follow [DEPLOYMENT.md](DEPLOYMENT.md) to go live. To run the app on your own computer first, follow [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).

**How the pieces fit together**

| Piece | What it is | Where it runs |
| --- | --- | --- |
| Frontend | The pages you see in the browser | Vercel |
| Backend | The program that stores data, searches for jobs, talks to the AI and reads Gmail | Render |
| Database | Where your profile, jobs and applications are stored (PostgreSQL) | Render |
| Disk | Where your resugit remote add origin https://github.com/shourya2004532/Career-Pilot.gitme files and form pictures are stored | Render, attached to the backend |
| AICredits | The service that answers AI requests | aicredits.in |

Your own computer is only used to set things up. Once deployed, everything keeps running when it is off.

**Keep a list.** You will collect about ten values on the way. Store them in a password manager, never in a file inside the project.

> Screens and menu names at Render, Vercel, Google and AICredits change from time to time. If a name here does not match, look for the closest one.

---

## A. Prerequisites

You need Windows 10 or 11, and these programs and accounts. All commands in this guide are for **PowerShell**: press Start, type `PowerShell`, press Enter.

| What | Where | Notes |
| --- | --- | --- |
| Node.js LTS, version 22 or 24 | https://nodejs.org/en/download | Includes npm. Accept the defaults. |
| Git | https://git-scm.com/download/win | Accept the defaults. |
| VS Code | https://code.visualstudio.com/ | For reading and editing files. |
| GitHub account | https://github.com/signup | Stores your copy of the code. |
| Render account | https://dashboard.render.com/register | Sign up with GitHub. |
| Vercel account | https://vercel.com/signup | Sign up with GitHub. |
| AICredits account | https://aicredits.in/ | Needs a small prepaid balance. |
| Google account | The one whose Gmail you want to connect | Optional. |

Close PowerShell after installing, open it again, and check:

```powershell
node --version   # v22.12 or newer, below v25
npm --version
git --version
```

If `npm` gives an error about running scripts being disabled, run this once and answer `Y`:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

**What it costs.** Render's persistent disk and uninterrupted background work need a paid service, and the free database is deleted after its trial period, so plan for a paid web service, a paid database and a small disk. AI is prepaid. Check today's prices before you start:

- Render: https://render.com/pricing
- Vercel: https://vercel.com/pricing
- AICredits: https://aicredits.in/pricing

---

## B. GitHub setup

### B1. Create the repository

1. Open https://github.com/new.
2. Repository name: `careerpilot`.
3. Choose **Private**.
4. Do not add a README, `.gitignore` or licence. The project has its own.
5. Select **Create repository**.

### B2. Connect the project and push

Unpack the project, then in PowerShell:

```powershell
cd C:\Users\YOU\careerpilot          # the folder that contains package.json
git init -b main
git config user.name "Your Name"
git config user.email "you@example.com"
npm install
npm run check:secrets                # must say: No secrets found
git add .
git status                           # no .env file may be listed
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR-NAME/careerpilot.git
git push -u origin main
```

Git opens a browser window the first time, to log in to GitHub.

### B3. Protect your secrets

A *secret* is any value that gives access: API keys, passwords, database addresses.

- Secrets go into `backend/.env` on your computer and into the **Environment** page on Render. Nowhere else.
- `.gitignore` already keeps `.env` files out of Git. Do not change that.
- Run `npm run check:secrets` before you push.
- If a secret was ever pushed, deleting it is not enough. Create a new one at the service it belongs to, and delete the old one there.

### B4. Recommended repository settings

On GitHub, open the repository, then **Settings**:

- **Advanced Security** (or **Code security**): turn on **Dependabot alerts**, and **Secret scanning** with **Push protection** if your plan offers them.
- **Branches** or **Rules**: protect `main` and require the check called **verify**. Render is set up to wait for this check before it deploys.

---

## C. AICredits setup

### C1. Create an API key

1. Log in at https://aicredits.in/ and add a small balance.
2. Open the API keys page in the dashboard and create a key called `careerpilot-production`.
3. Set a **budget** on the key, for example ₹200 a month. CareerPilot has its own limit, but that one is based on estimates. The limit at AICredits is the one that counts for your money.
4. Copy the key. It starts with `sk-` and is shown once. Put it in your password manager.

Create a second key called `careerpilot-development` with a smaller budget if you also run the app on your computer.

### C2. Look at the available models

This reads the public catalogue. It costs nothing and needs no key.

```powershell
$models = (Invoke-RestMethod "https://api.aicredits.in/v1/models").data
$models |
  Where-Object { $_.is_active -and ($_.endpoints -join " ") -match "chat/completions|responses" -and $_.output_cost_per_token_inr -gt 0 } |
  Sort-Object { [double]$_.output_cost_per_token_inr } |
  Select-Object -First 40 id,
    @{ n = "InPerMillion";  e = { [math]::Round([double]$_.input_cost_per_token_inr * 1e6, 2) } },
    @{ n = "OutPerMillion"; e = { [math]::Round([double]$_.output_cost_per_token_inr * 1e6, 2) } },
    endpoints |
  Format-Table -AutoSize
```

Prices are in rupees for a million tokens. A token is about four letters of English. The same list is in the app later, under **AI activity**, **Find a model**.

### C3. Check which endpoint a model supports

An *endpoint* is the address a request is sent to. CareerPilot supports two: `/v1/chat/completions` and `/v1/responses`. Do not assume that a model supports both, and in particular do not assume that a Codex model supports chat completions. Check it:

```powershell
$model = "PUT-A-MODEL-ID-HERE"       # copy it exactly, including the part before the slash
$models | Where-Object id -eq $model | Format-List id, is_active, endpoints, supported_apis, context_length
```

### C4. Choose a model

Choose one that:

- is active, and lists one of the two endpoints;
- can answer in JSON (see https://aicredits.in/docs/structured-outputs);
- is cheap. The work here is short comparisons and short texts, so a small, fast model is enough;
- is **not** a model that thinks for a long time before it answers. Hidden thinking counts as output, and CareerPilot allows 800 output tokens, so such a model may return nothing. If you need one, raise `AI_MAX_OUTPUT_TOKENS`.

As an example of how to judge: on 16 December 2026 the catalogue listed `openai/gpt-6-luna` as a chat model at about ₹10 in and ₹48 out for a million tokens. At those prices the largest request CareerPilot makes by default (4,000 in, 800 out) costs about ₹0.08. **This model was seen in the catalogue but was not tested with CareerPilot.** Run C5 before you rely on any model.

### C5. Test the API

This sends one real, very small request and costs a fraction of a rupee.

```powershell
$key = Read-Host "AICredits API key"          # in PowerShell 7 add -MaskInput to hide it
$body = @{
  model = $model
  max_tokens = 200
  response_format = @{ type = "json_object" }
  messages = @(
    @{ role = "system"; content = "Reply with JSON." }
    @{ role = "user"; content = 'Reply with {"ok": true}' }
  )
} | ConvertTo-Json -Depth 5

$r = Invoke-RestMethod -Method Post -Uri "https://api.aicredits.in/v1/chat/completions" `
  -Headers @{ Authorization = "Bearer $key" } -ContentType "application/json" -Body $body
$r.choices[0].message.content
$r.usage
```

You should see `{"ok": true}` and the token counts. For a model that only supports the Responses API:

```powershell
$body = @{
  model = $model
  max_output_tokens = 200
  instructions = "Reply with JSON."
  input = 'Reply with {"ok": true}'
  text = @{ format = @{ type = "json_object" } }
} | ConvertTo-Json -Depth 5
$r = Invoke-RestMethod -Method Post -Uri "https://api.aicredits.in/v1/responses" `
  -Headers @{ Authorization = "Bearer $key" } -ContentType "application/json" -Body $body
$r.output | ConvertTo-Json -Depth 6
$r.usage
```

| Answer | Meaning |
| --- | --- |
| 401 | The key is wrong. |
| 402 | The balance or the budget of the key is used up. |
| 404 or 400 | The model ID is wrong, or the model does not support this endpoint or setting. Try another. |
| 429 | Too many requests. Wait a minute. |

Clear the key from the window when you are done: `Remove-Variable key`.

### C6. Usage and spending

- Every request costs *input tokens × input price + output tokens × output price*.
- AICredits adds a currency buffer and a fee to the provider's price (https://aicredits.in/pricing). CareerPilot adds 10% to the catalogue price for this. If your bill differs, change `AI_COST_MULTIPLIER`.
- CareerPilot books the highest possible cost before each request and refuses the request if the monthly budget would be passed. The default is ₹200.
- The **AI activity** page shows every request. Compare it with the AICredits dashboard after the first week.

### C7. Where the key goes

Only into `AICREDITS_API_KEY` on the **backend**: in `backend/.env` locally, and in Render's Environment page in production. Never into Vercel, and never into a variable that starts with `VITE_`.

---

## D. Render PostgreSQL setup

There are two ways to create the database, the disk and the backend on Render:

- **Blueprint (recommended).** Render reads `render.yaml` from your repository and creates all three. Go to DEPLOYMENT.md, steps 3 to 6. Read D to F here to understand what is created.
- **By hand.** Follow D, E and F below.

### D1. Create the database

1. In the [Render dashboard](https://dashboard.render.com/), select **New**, then **Postgres**.
2. Name: `careerpilot-db`. Database: `careerpilot`. User: `careerpilot`.
3. **Region:** choose the one nearest to you. From India that is usually Singapore. Remember it: the backend must be in the **same** region, and a region cannot be changed later.
4. **PostgreSQL version:** the newest one offered. CareerPilot was tested with version 16 and uses no feature that later versions removed.
5. **Plan:** the smallest *paid* plan is enough for one person. Do not use the free plan for real data: free databases expire after 30 days and have no backups (https://render.com/docs/free).
6. Select **Create Database** and wait until the status is **Available**.

### D2. Get the Internal Database URL

Open the database and find **Connections**. It shows two addresses:

- **Internal Database URL**: works only between services in the same region of your Render account. It is faster and is not reachable from the internet. **The backend uses this one.**
- **External Database URL**: works from your own computer. Use it only for backups.

An address looks like this, and it contains the password:

```text
postgresql://USER:PASSWORD@HOST/DATABASE
```

Treat the whole address as a secret.

### D3. Close the outside door

On the database page, find **Networking** or **Access Control** and remove the entry `0.0.0.0/0`. The backend still works, because it uses the internal address. When you want to make a backup from home, add your own IP address for that time only.

---

## E. Render Persistent Disk setup

### E1. Why a disk is needed

A normal Render service has a temporary filesystem. Everything written to it is lost whenever the service restarts or is deployed. A *persistent disk* keeps its contents. Your resumes must be on it.

| | Temporary filesystem | Persistent disk |
| --- | --- | --- |
| Survives a deploy | No | Yes |
| Path | Everywhere else | `/var/data/careerpilot` and below |
| Holds | The program | Resumes, generated resumes, form pictures, exports |

### E2. Add the disk

A disk belongs to a service, so create the service first (part F). Then open the service, select **Disk** in the menu, and:

1. Name: `careerpilot-files`.
2. **Mount path:** `/var/data/careerpilot`. This is the folder in which the disk appears. It must match `UPLOAD_STORAGE_PATH` exactly.
3. Size: 1 GB. You can make it larger later, but never smaller.
4. Save. Render deploys the service again.

Good to know (https://render.com/docs/disks):

- A disk belongs to one service, and that service can only run as one copy.
- Each deploy causes a short interruption, because the old copy must let go of the disk first. Background tasks continue afterwards.
- Build and pre-deploy commands cannot see the disk.

### E3. Backup and recovery

Render currently takes a snapshot of each disk every day and keeps it for seven days. You can restore one from the service's **Disk** page. A restore replaces the whole disk. Check that this is still offered, and do not rely on it alone: make your own copy once a month, as DEPLOYMENT.md step 22 shows.

---

## F. Render backend setup

### F1. Connect GitHub and create the Web Service

1. In the dashboard, select **New**, then **Web Service**.
2. Connect GitHub, give Render access to the `careerpilot` repository only, and choose it.
3. Fill in:

| Field | Value |
| --- | --- |
| Name | `careerpilot-api` (it becomes part of the address) |
| Language / Runtime | `Node` |
| Branch | `main` |
| Region | The same as the database |
| Root Directory | Leave empty |
| Build Command | `npm ci --workspace backend --include=dev && npm run build --workspace backend && npm run browser:install --workspace backend` |
| Start Command | `node backend/dist/main.js` |
| Instance type | A paid one. 512 MB works without form automation. Choose 2 GB or more if you want to turn form automation on. |

In a test, the backend used 320 to 360 MB before it opened a browser.

### F2. Advanced settings

| Field | Value | What it does |
| --- | --- | --- |
| Pre-Deploy Command | `npm run prisma:deploy --workspace backend` | Updates the database structure before the new version starts. If it fails, the old version keeps running. |
| Health Check Path | `/api/health` | Render asks this address whether the app works. |
| Auto-Deploy | After CI checks pass | Deploys only what passed the tests. |

### F3. Environment variables

An *environment variable* is a named setting that is kept outside the code. Open **Environment** and add the ones in part J. Create the three random secrets in PowerShell, once for each:

```powershell
npm run secret -w backend
```

---

## G. Vercel setup

1. Open `frontend/vercel.json` in VS Code and replace `YOUR-BACKEND` with the name in your Render address. For `https://careerpilot-api.onrender.com` that is `careerpilot-api`. Commit and push:

   ```powershell
   git add frontend/vercel.json
   git commit -m "Set the backend address"
   git push
   ```

   This line makes Vercel forward everything under `/api` to the backend. The browser then talks to one address only, which is what lets the login cookie work in every browser.

2. Open https://vercel.com/new and import the `careerpilot` repository.
3. **Root Directory:** select **Edit** and choose `frontend`. Leave "Include files outside the root directory" turned on.
4. **Framework Preset:** Vite. The other build settings come from `vercel.json`.
5. **Environment Variables:** none are needed. Never add a key or password here.
6. Select **Deploy**. Afterwards, Vercel shows your address, for example `https://careerpilot-abc.vercel.app`.
7. Go back to Render and set `FRONTEND_URL` to exactly this address, without a slash at the end.

A missing replacement in step 1 stops the build with a message that says so.

---

## H. Gmail OAuth setup

Optional. Without it, everything else works and you change statuses by hand.

*OAuth* lets you give an app limited access to your Google account without telling it your password. You create a small "app" at Google that belongs to you.

### H1. Project and API

1. Open https://console.cloud.google.com/ and log in with your Google account.
2. Open the project list at the top, select **New project**, name it `careerpilot`, and create it. Make sure it is the selected project.
3. Open https://console.cloud.google.com/apis/library/gmail.googleapis.com and select **Enable**.

### H2. Consent screen

1. Open https://console.cloud.google.com/auth/overview and select **Get started**.
2. App name `CareerPilot`, your email as support email.
3. Audience: **External** (the only choice for a normal Gmail account).
4. Your email again as contact, agree to the policy, and create.
5. Under **Data Access**, select **Add or remove scopes**, and add this one only:

   ```text
   https://www.googleapis.com/auth/gmail.readonly
   ```

   It allows reading. It does not allow sending, changing or deleting.
6. Under **Audience**, add your own Gmail address as a **test user**.

### H3. Testing or In production

While the app's status is **Testing**, Google ends its access after **seven days**, and you must connect again each week (https://support.google.com/cloud/answer/15549945). To avoid that, select **Publish app** under **Audience**. For personal use you do not need Google's verification, but Google then shows a warning, "Google hasn't verified this app", when you connect. Because it is your own app, you can continue through **Advanced**.

Google sometimes keeps the **Publish app** button disabled for personal projects. If that happens to you, stay in Testing. CareerPilot notices when the access ends, and shows a **Connect again** button and a notification.

### H4. OAuth client and redirect URI

1. Open **Clients**, then **Create client**.
2. Application type: **Web application**. Name: `CareerPilot`.
3. Under **Authorized redirect URIs**, add the address Google sends you back to. Use the **Vercel** address, not the Render one:

   ```text
   https://YOUR-PROJECT.vercel.app/api/email/gmail/callback
   ```

   For use on your computer, add this one too, or better, create a second client for it:

   ```text
   http://localhost:5173/api/email/gmail/callback
   ```
4. Create. Copy the **Client ID** and the **Client secret** into your password manager.
5. On Render, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI`. The last one must be the same as in step 3, character for character. Set all three or none: the backend refuses to start with only some of them.

### H5. Test it

1. In CareerPilot, open **Email** and select **Connect Gmail**.
2. Choose your account, continue through the warning, and tick the box that allows reading Gmail.
3. You come back to the Email page, and the first sync starts. It looks at the last 30 days.
4. Send yourself a message with the subject `Thank you for applying to Test Company`, and select **Check now**. It appears in the list. No status changes, because no application fits it.

| Message | What to do |
| --- | --- |
| `redirect_uri_mismatch` | The address in step H4 and `GOOGLE_REDIRECT_URI` differ. |
| `access_denied`, "app is being tested" | Add your address as a test user (H2, step 6). |
| "You did not give permission to read Gmail" | Connect again and tick the Gmail box. |

---

## I. Initial account bootstrap

CareerPilot has exactly one account. It is created once, with a secret that only you know. There is no sign-up page.

### I1. Create the bootstrap secret

```powershell
npm run secret -w backend
```

Set the result as `BOOTSTRAP_SECRET` on Render, and wait until the deploy has finished.

### I2. Create the account

**Way 1, from PowerShell:**

```powershell
$api = "https://YOUR-BACKEND.onrender.com"
$secret = Read-Host "Bootstrap secret"
$password = Read-Host "Password for the new account (at least 12 characters)"
$body = @{ email = "you@example.com"; password = $password; fullName = "Your Name" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$api/api/auth/bootstrap" -Headers @{ "X-Bootstrap-Secret" = $secret } -ContentType "application/json" -Body $body
Remove-Variable secret, password, body
```

The answer is your email address.

**Way 2, on the server.** This needs no bootstrap secret, because only you can open this shell. On Render, open the service, select **Shell**, and run:

```bash
cd /opt/render/project/src
npm run admin -w backend -- create-account
```

### I3. Check that nobody else can register

```powershell
$body = @{ email = "someone@example.com"; password = "a long enough password" } | ConvertTo-Json
foreach ($path in "register", "bootstrap") {
  try   { Invoke-RestMethod -Method Post -Uri "$api/api/auth/$path" -Headers @{ "X-Bootstrap-Secret" = "x" } -ContentType "application/json" -Body $body }
  catch { "$path -> HTTP $([int]$_.Exception.Response.StatusCode)" }
}
```

Both lines must say `HTTP 403`.

### I4. Remove the bootstrap secret

On Render, delete `BOOTSTRAP_SECRET` from the Environment page and save. The app does not need it again, and it starts without it. Creating accounts is already impossible at this point; this removes a value that has no more use.

**If you forget your password,** open the Render **Shell** and run:

```bash
cd /opt/render/project/src
npm run admin -w backend -- reset-password
```

This also ends every open session.

---

## J. Final configuration checklist

All of these belong to the **backend on Render** (**Environment** page), or to `backend/.env` on your computer. The frontend needs none.

### Required

| Variable | What it is | Where you get it |
| --- | --- | --- |
| `NODE_ENV` | `production` on Render | Fixed |
| `FRONTEND_URL` | The address in your browser, without a slash at the end | Vercel, part G |
| `BACKEND_URL` | The address of the backend | Render, top of the service page |
| `DATABASE_URL` | The **internal** database address | Render, part D2 |
| `JWT_SECRET` | Signs the short login token | `npm run secret -w backend` |
| `JWT_REFRESH_SECRET` | Signs the long login token. Must differ from the one above | `npm run secret -w backend` |
| `TOKEN_ENCRYPTION_KEY` | Encrypts the Gmail access in the database. **Keep a copy** | `npm run secret -w backend` |
| `UPLOAD_STORAGE_PATH` | `/var/data/careerpilot` | Must equal the disk's mount path |
| `PLAYWRIGHT_BROWSERS_PATH` | `/opt/render/project/src/.playwright` | Fixed. Where the browser for form automation is stored |
| `NODE_VERSION` | `22` | Fixed. Read by Render itself |

`PORT` is set by Render. Do not add it.

### Needed for one step or one feature

| Variable | Feature | Where you get it |
| --- | --- | --- |
| `BOOTSTRAP_SECRET` | Creating the account. Delete it afterwards | Part I |
| `AICREDITS_API_KEY`, `AICREDITS_MODEL` | AI. Without them, CareerPilot uses rules only | Part C |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Gmail | Part H |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | One search across many job boards | Free key from https://developer.adzuna.com |
| `AUTOMATION_ENABLED` | `true` allows filling in forms. Needs 2 GB of memory | Read [docs/AUTOMATION.md](docs/AUTOMATION.md) first |

### Optional, with good defaults

| Variable | Default | Meaning |
| --- | --- | --- |
| `APP_MODE` | `single-user` | The only mode that exists |
| `ALLOW_REGISTRATION` | `false` | The backend refuses to start with `true` |
| `AICREDITS_BASE_URL` | `https://api.aicredits.in/v1` | Address of the AI service |
| `AICREDITS_API_MODE` | `auto` | `chat` or `responses` forces one endpoint |
| `AI_MONTHLY_BUDGET` | `200` | Budget in INR for a new account. Later you change it in the app |
| `AI_MAX_INPUT_TOKENS`, `AI_MAX_OUTPUT_TOKENS`, `AI_MAX_RETRIES` | `4000`, `800`, `2` | Limits for one request |
| `AI_TIMEOUT_SECONDS` | `60` | Longest wait for an answer |
| `AI_COST_MULTIPLIER` | `1.1` | Added to catalogue prices for fees |
| `UPLOAD_STORAGE_TYPE` | `local` | The only type. It means "a folder", which on Render is the disk |
| `MAX_UPLOAD_MB` | `5` | Largest resume file |
| `ADZUNA_COUNTRY` | `in` | Two-letter country code |
| `ACCESS_TOKEN_TTL_MINUTES`, `REFRESH_TOKEN_TTL_DAYS` | `15`, `30` | How long a login lasts |
| `COOKIE_SAMESITE` | `lax` | Keep it, unless DEPLOYMENT.md step 14 tells you otherwise |
| `LOGIN_MAX_FAILURES`, `LOGIN_WINDOW_MINUTES` | `5`, `15` | Wrong passwords before a pause |
| `RATE_LIMIT_PER_MINUTE` | `300` | Requests allowed from one address |
| `TRUST_PROXY_HOPS` | `1` | Proxies in front of the backend |
| `WORKER_ENABLED`, `SCHEDULER_ENABLED` | `true` | Background work in this process |
| `WORKER_CONCURRENCY` | `2` | Background tasks at the same time |
| `MAX_BROWSER_CONCURRENCY` | `1` | Browsers at the same time |
| `CHROMIUM_EXECUTABLE_PATH` | empty | Only if you use your own browser |

### Tick these off

- [ ] The repository is private, and `npm run check:secrets` finds nothing.
- [ ] The database and the backend are in the same region.
- [ ] `DATABASE_URL` is the **internal** address, and outside access to the database is closed.
- [ ] The disk's mount path and `UPLOAD_STORAGE_PATH` are the same.
- [ ] `TOKEN_ENCRYPTION_KEY` is saved in a password manager.
- [ ] `YOUR-BACKEND` is replaced in `frontend/vercel.json`, and Vercel has no secrets.
- [ ] `FRONTEND_URL` is exactly the Vercel address.
- [ ] The account exists, part I3 shows 403 twice, and `BOOTSTRAP_SECRET` is deleted.
- [ ] In the app: **AI activity**, **Test connection** says that the model answered.
- [ ] In the app: **Email** shows Gmail as connected, if you want it.
