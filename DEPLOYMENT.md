# Deployment

This guide puts CareerPilot online. It assumes that you have the accounts and keys from [SETUP_GUIDE.md](SETUP_GUIDE.md). Each heading says where the step happens: **Render**, **Vercel**, **GitHub**, **Google** or **PowerShell**.

Do the steps in this order. The first time takes about an hour.

---

## 1. The production architecture

```text
 Your browser
      |  https://YOUR-PROJECT.vercel.app
      v
 VERCEL   serves the pages, and forwards /api/... to Render
      |  https
      v
 RENDER   one web service: API + worker + scheduler
      |-- Render PostgreSQL   internal address, same region
      |-- Persistent Disk     /var/data/careerpilot
      |-- AICredits, Gmail, job boards, and the sites you allow
```

One service runs everything, so there is one thing to pay for and to watch. Work in progress is stored in the database, so it continues after a restart.

**Five addresses that are easy to mix up**

| Name | Example | Used by | Where it goes |
| --- | --- | --- | --- |
| Internal Database URL | `postgresql://USER:PASSWORD@dpg-abc-a/careerpilot` | The backend on Render. Works only inside Render, in the same region | `DATABASE_URL` on Render |
| External Database URL | `postgresql://USER:PASSWORD@dpg-abc-a.singapore-postgres.render.com/careerpilot` | Your own computer, for backups | Nowhere. Use it only when you need it |
| Persistent Disk mount path | `/var/data/careerpilot` | A folder, not a web address. The disk appears there | The disk's settings, and `UPLOAD_STORAGE_PATH` |
| Backend URL | `https://careerpilot-api.onrender.com` | Vercel, health checks, and you for tests | `frontend/vercel.json`, and `BACKEND_URL` on Render |
| Frontend API URL | `/api` | The pages in the browser. It is on the **Vercel** address and is forwarded to the backend URL | Nothing to set. `VITE_API_BASE_URL` stays empty |

And the **frontend URL**, `https://YOUR-PROJECT.vercel.app`, is the one you open. It goes into `FRONTEND_URL` on Render.

---

## 2. Prepare the repository (PowerShell, GitHub)

```powershell
npm install
npm run build
npm run check:secrets
git status
git push
```

On GitHub, open **Actions** and wait until the run called **CI** is green. It applies the migrations to an empty database with the production command and runs every test.

If GitHub says that the account has no free minutes for a private repository, see https://docs.github.com/billing. You can then set Render's Auto-Deploy to **On Commit**, but run `npm test` yourself before each push.

---

## 3. Create the database (Render)

**With the Blueprint (recommended).** This does steps 3, 5, 6 and most of 8 in one go.

1. Check `region` and `plan` in `render.yaml` against https://render.com/pricing. Region and database version cannot be changed later. Plan names change sometimes; Render tells you if one is no longer valid.
2. In the [Render dashboard](https://dashboard.render.com/), select **New**, then **Blueprint**, and choose your repository.
3. Render lists one database and one web service, and asks for five values:

   | Value | Enter |
   | --- | --- |
   | `FRONTEND_URL` | `https://example.vercel.app` for now. You correct it in step 12 |
   | `BACKEND_URL` | `https://careerpilot-api.onrender.com`. Correct it later if Render gives you another name |
   | `BOOTSTRAP_SECRET` | A new value from `npm run secret -w backend` |
   | `AICREDITS_API_KEY` | Your production key |
   | `AICREDITS_MODEL` | The model you tested in SETUP_GUIDE.md, part C |

4. Select **Apply**. Render creates the three other secrets itself.
5. Open the service, then **Environment**, and copy `TOKEN_ENCRYPTION_KEY` to your password manager.

Continue with step 4 to check the result.

**By hand.** Follow SETUP_GUIDE.md, part D.

## 4. Connect the database (Render)

- With the Blueprint, `DATABASE_URL` is already connected to the internal address.
- By hand: open the database, copy the **Internal Database URL**, open the web service, then **Environment**, and set `DATABASE_URL`.

Check on the database page that outside access is closed (no `0.0.0.0/0`).

## 5. Create the Web Service (Render)

Done by the Blueprint. By hand: SETUP_GUIDE.md, part F.

## 6. Add the Persistent Disk (Render)

Done by the Blueprint. By hand: SETUP_GUIDE.md, part E. Check on the service's **Disk** page that the mount path is `/var/data/careerpilot`.

If the disk is missing or the path is different, the log says: `... is on the same filesystem as the application. Files will be lost on the next deploy.`

## 7. Build and start commands (Render)

Under **Settings**, they must be:

| Setting | Value |
| --- | --- |
| Root Directory | empty |
| Build Command | `npm ci --workspace backend --include=dev && npm run build --workspace backend && npm run browser:install --workspace backend` |
| Pre-Deploy Command | `npm run prisma:deploy --workspace backend` |
| Start Command | `node backend/dist/main.js` |
| Health Check Path | `/api/health` |

`--include=dev` is needed because `NODE_ENV=production` would otherwise leave out the compiler.

The browser is installed without `--with-deps`. That option installs system packages, which Render's Node environment does not allow. Other people report that Chromium runs there without it, but **this was not tested on Render for this project**. Step 20 shows how to find out. Everything except form automation works without the browser.

## 8. Production environment variables (Render)

Open **Environment** and compare it with SETUP_GUIDE.md, part J. `backend/.env.production.example` lists the same names. Saving a change deploys the service again.

If the service does not start, open **Logs**. A wrong value gives a list such as:

```text
Invalid configuration:
  - FRONTEND_URL: Production URLs must use https: http://...
```

## 9. Database migrations (Render)

A *migration* is a file with SQL that changes the structure of the database. The pre-deploy command runs this before each new version starts:

```bash
npx prisma migrate deploy
```

It applies only the files that were not applied before, in order, and never deletes data by itself. If it fails, Render stops the deploy, and the old version keeps running with the old structure.

After the first deploy, look for `migrations have been successfully applied` in the log, and then for:

```text
CareerPilot API is listening on port 10000 (production). Public address: https://...
```

Now open `https://YOUR-BACKEND.onrender.com/api/health`. It must answer:

```json
{"status":"ok","database":true,"storage":true}
```

**Changing the structure safely later**

1. Create and test the migration locally (LOCAL_DEVELOPMENT.md, step 7).
2. Read the SQL. `DROP` and `ALTER COLUMN ... TYPE` can lose data.
3. The old version runs until the new one is ready, so the new structure must also work with the old code. To rename or remove something, use two deploys: first add the new column and use it, later remove the old one.
4. Make a backup (step 22) before any migration that drops or converts something.
5. Push. Never run `prisma db push` or `prisma migrate reset` on production.

If a migration failed half-way, read the error in the log, repair the database or restore the backup, and then mark it in the Render **Shell**:

```bash
cd /opt/render/project/src/backend
npx prisma migrate resolve --rolled-back MIGRATION_FOLDER_NAME
```

## 10. Create the account (PowerShell)

Follow SETUP_GUIDE.md, part I: create the account, check that `register` and `bootstrap` both answer 403, then delete `BOOTSTRAP_SECRET` on Render.

## 11. Deploy the frontend (Vercel)

1. Put the backend's name into `frontend/vercel.json`, in place of `YOUR-BACKEND`, and push.
2. Open https://vercel.com/new and import the repository.
3. Set **Root Directory** to `frontend`. Leave the other build settings as they are.
4. Select **Deploy**, and note the address under **Domains**. Use the short, permanent one, not the long one that belongs to a single deployment.

## 12. Frontend environment variables (Vercel) and FRONTEND_URL (Render)

- **Vercel:** nothing to add. Anything that starts with `VITE_` becomes part of the public pages, and the build stops if such a name looks like a secret.
- **Render:** set `FRONTEND_URL` to the Vercel address, for example `https://careerpilot-abc.vercel.app`, and `BACKEND_URL` to the Render address. No slash at the end. Save.

## 13. CORS and request origin (Render)

*CORS* is the browser rule that decides which sites may read the answers of another site. CareerPilot allows only the addresses in `FRONTEND_URL`, and it also refuses every change that comes from another origin. Neither replaces the login.

To allow two addresses, for example during a change of domain, separate them with a comma:

```text
FRONTEND_URL=https://careerpilot.example.com,https://careerpilot-abc.vercel.app
```

Gmail always returns to the first one. Vercel's preview deployments have other addresses, so you cannot log in there. That is intended.

## 14. HTTPS and your own domain (Vercel, optional)

Both providers use HTTPS automatically, and the backend refuses to start in production with an `http://` address.

For your own domain:

1. Vercel: **Settings**, **Domains**, add `careerpilot.example.com`, and create the DNS record it shows at your domain provider.
2. Render: put the new address first in `FRONTEND_URL`.
3. Google: add the new redirect address (step 15).

Keep the API behind `/api` on the same domain. Only if you must call the backend directly: give it a name under the same main domain, such as `api.example.com`, set `VITE_API_BASE_URL=https://api.example.com/api` on Vercel and deploy again. Keep `COOKIE_SAMESITE=lax`. Calling the `onrender.com` address directly from a `vercel.app` page would need `COOKIE_SAMESITE=none`, and many browsers block such cookies.

## 15. Gmail redirect address (Google, Render)

1. Google: https://console.cloud.google.com/auth/clients, open the client, and add under **Authorized redirect URIs**:

   ```text
   https://YOUR-PROJECT.vercel.app/api/email/gmail/callback
   ```
2. Render: set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` with the same address.

## 16. Check the health (PowerShell)

```powershell
Invoke-RestMethod "https://YOUR-BACKEND.onrender.com/api/health"     # the backend itself
Invoke-RestMethod "https://YOUR-PROJECT.vercel.app/api/health"       # through Vercel
```

Both must show `status: ok`. If only the first works, the name in `frontend/vercel.json` is wrong.

## 17. Test the login (browser)

1. Open the Vercel address. You see the login page, with no way to register.
2. Log in, and reload the page. You stay logged in.
3. Log out. Opening `/jobs` brings you back to the login page.

## 18. Test resume upload and the disk (browser, Render)

1. **Resumes**, **Upload resume**. After a few seconds, **Open** shows the preview and what was read.
2. On Render, select **Manual Deploy**, **Restart service**. When it runs again, open the resume again. If it is still there, the disk works.

## 19. Test AI (browser)

1. **AI activity**, **Test connection**. This sends one real request. It must say that the model answered, and **Last test** shows **Working** with the endpoint that was used.
2. The request appears in the list below with its tokens and cost. Compare it with the AICredits dashboard.

## 20. Test background work (browser)

1. **Preferences**: add a role, then under **Job sources** add a company that uses Greenhouse, Lever or Ashby, and select **Test**.
2. **Jobs**, **Search now**. New jobs appear, and their scores follow.
3. **Settings**, **Background work** lists each task. Close the browser for an hour, and look again: scheduled tasks ran without you.

**If you want form automation:**

1. Choose a Render plan with 2 GB of memory or more, and set `AUTOMATION_ENABLED=true`.
2. Find out whether the browser starts. In the Render **Shell**:

   ```bash
   cd /opt/render/project/src
   node -e "require('playwright').chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']}).then(async b=>{console.log('works', b.version()); await b.close()}).catch(e=>console.log(e.message))"
   ```

   `works` and a version number is what you want. If it lists missing libraries, Render's environment lacks something Chromium needs. Set `AUTOMATION_ENABLED=false` again and use manual mode. CareerPilot does not use Docker, which would be the other way to add them.
3. Read [docs/AUTOMATION.md](docs/AUTOMATION.md) before you allow a site.

## 21. Test email (browser)

Follow SETUP_GUIDE.md, part H5. Then look at **Settings**, **Integrations**: every line shows its real state.

---

## 22. Backup and recovery

**What must be saved:** the database, the disk, and `TOKEN_ENCRYPTION_KEY`.

### What Render does

- Paid databases can be restored to a moment in the last few days: database page, **Recovery**. The time depends on your plan (https://render.com/docs/postgresql-backups).
- Disks are copied once a day, and each copy is kept for seven days: service page, **Disk** (https://render.com/docs/disks).

Both stop when the service or your account is deleted. So keep your own copy as well, for example on the first day of each month.

### Your own copy of the database (PowerShell)

Install the PostgreSQL tools from https://www.postgresql.org/download/windows/. During the installation, only **Command Line Tools** is needed. Use at least the version of your Render database. Allow your own IP address on the database page for a moment, and then:

```powershell
$db = Read-Host "External Database URL"
$day = Get-Date -Format yyyy-MM-dd
& "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" --format=custom --no-owner --file "careerpilot-$day.dump" $db
Remove-Variable db
```

Remove your IP address again. The file contains your whole job search, so store it encrypted.

### Your own copy of the files

In the Render **Shell**:

```bash
tar czf /var/data/careerpilot/temporary/files.tar.gz -C /var/data/careerpilot resumes generated attachments
```

Copy it to your computer with the SSH address from the service's **Connect** menu. This needs an SSH key in your Render account (https://render.com/docs/ssh):

```powershell
scp YOUR-SERVICE@ssh.singapore.render.com:/var/data/careerpilot/temporary/files.tar.gz .
```

Then delete it on the server: `rm /var/data/careerpilot/temporary/files.tar.gz`. The daily cleanup also removes it.

### Restore

1. Render: suspend the web service, so that nothing writes during the restore.
2. Create a new, empty database, and load the copy:

   ```powershell
   & "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe" --no-owner --dbname (Read-Host "External Database URL of the NEW database") careerpilot-2027-01-01.dump
   ```
3. Set `DATABASE_URL` to the new database's internal address, and resume the service.
4. Copy the archive back with `scp`, and unpack it in the Shell: `tar xzf files.tar.gz -C /var/data/careerpilot`.
5. Use the old `TOKEN_ENCRYPTION_KEY`. With another one, everything works except Gmail, which must be connected again.

Try a restore once, into a spare database. A backup that was never restored is only a hope.

---

## 23. Monitoring and troubleshooting

| Where | What you see |
| --- | --- |
| Render, **Logs** | One JSON line for each event. Search for `"level":"error"` |
| Render, **Metrics** | Memory and CPU. Constantly near the limit means a larger plan |
| Render, **Notifications** | Turn on messages for failed deploys and failed health checks |
| CareerPilot, **Settings**, **Background work** | Failed tasks and their reasons |
| CareerPilot, **AI activity** | Failed AI requests and spending |

| Problem | Likely cause |
| --- | --- |
| The deploy fails during the build | Read the first error in the log. After a change of packages, commit `package-lock.json` as well |
| The deploy fails in the pre-deploy step | A migration failed. The old version still runs. See step 9 |
| The health check fails with `"database":false` | Wrong `DATABASE_URL`, or another region |
| The health check fails with `"storage":false` | The disk is full or missing |
| Login works, but you are logged out at once | `FRONTEND_URL` is not the address in your browser, or the page calls the backend directly (step 14) |
| `This request did not come from the CareerPilot site` | The same: `FRONTEND_URL` does not match |
| Vercel shows 404 under `/api` | The name in `frontend/vercel.json` is wrong |
| The service restarts again and again, "Ran out of memory" | Choose a larger plan, or turn off form automation |

More in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

---

## 24. Deploying changes

```powershell
git checkout -b my-change
# change something, then:
npm run lint
npm run typecheck
npm test
npm run check:secrets
git add .
git commit -m "Describe the change"
git push -u origin my-change
```

Open a pull request on GitHub, wait for the check **verify**, and merge. Then:

- **Render** builds, runs the migrations and starts the new version, if something in `backend/` or the package files changed. Because of the disk, there is a short interruption. Running tasks go back to the queue.
- **Vercel** builds and publishes the frontend.

**When a change touches both parts,** they do not go live at the same second. Add to the API first, and remove old parts of it in a later change.

**Going back.** Vercel: **Deployments**, the earlier one, **Promote to Production** or **Instant Rollback**. Render: **Events** or **Deploys**, the earlier one, **Rollback**. A rollback does not undo a migration, which is why step 9 asks for structures that also work with the old code. Render turns automatic deploys off after a rollback; turn them on again later.

**Changing a secret**

| Secret | Effect of a change |
| --- | --- |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | You must log in again |
| `TOKEN_ENCRYPTION_KEY` | Gmail must be disconnected and connected again |
| `AICREDITS_API_KEY` | None. Delete the old key at AICredits |
| `GOOGLE_CLIENT_SECRET` | None if the client stays the same |
| Database password | Change it on the database page, and update `DATABASE_URL` if you set it by hand |

**Updating packages.** Once a month: `npm outdated`, `npm update`, `npm audit`, then all tests. Render and the CI read the exact versions from `package-lock.json`. The Playwright package and its browser belong together; the build installs the right one.

---

## 25. Security checklist

- [ ] The repository is private, and `npm run check:secrets` finds nothing.
- [ ] GitHub, Render, Vercel, Google and AICredits accounts use two-factor authentication. Whoever controls these accounts controls CareerPilot.
- [ ] `POST /api/auth/register` and `POST /api/auth/bootstrap` answer 403.
- [ ] `BOOTSTRAP_SECRET` is deleted.
- [ ] The password is long and used nowhere else.
- [ ] The database accepts no connections from outside.
- [ ] `NODE_ENV` is `production`, and both addresses use `https://`.
- [ ] Vercel has no secrets.
- [ ] The AICredits key has its own budget.
- [ ] `AUTOMATION_ENABLED` is `false`, unless you use it, and you read the terms of every site you allowed.
- [ ] A backup exists outside Render, and you restored one for practice.

[docs/SECURITY.md](docs/SECURITY.md) explains what protects what, and what is not protected.
