# Security

## One account

| Layer | What it does |
| --- | --- |
| Interface | No sign-up page or link |
| API | `POST /auth/register` always answers 403. There is no code behind it |
| Service | `UsersService` refuses when a user exists |
| Database | A trigger refuses a second row in `User`, for any client |
| Configuration | The backend does not start with `ALLOW_REGISTRATION=true` |

**Bootstrap** works only while the user table is empty, was never completed before, and the secret is right. It runs in one transaction that locks the configuration row, so of several attempts at the same time one succeeds. After that it stays closed, even if the user row is deleted.

**Recovery** needs access to the server's shell: `npm run admin -w backend -- reset-password`. Passwords are typed, not passed as arguments, so they do not stay in the shell's history.

## Login

- Argon2id hashes. An unknown email takes as long as a wrong password, and gives the same answer.
- Access token: 15 minutes. Refresh token: 30 days, changed at every use, stored as a hash. Using an old one again ends the session, except within 15 seconds, which is a second browser tab.
- Each request also checks that the session still exists, so logout and password changes work at once.
- Cookies are `HttpOnly`, `Secure` (in production) and `SameSite=Lax`. Scripts cannot read them.
- Five wrong passwords from one address pause logins for that address. Fifty from any address pause them for the account.

## Requests

- Changes are accepted only from the origins in `FRONTEND_URL` (protection against CSRF). CORS allows the same origins. Neither replaces the login.
- Zod validates every body and query, and drops unknown fields. A user id from the browser is never used.
- Limits: 300 requests a minute for each address, fewer for login, uploads and AI. They are counted in memory, which fits a single service.
- Errors never contain stack traces or database details.

## Data

- Gmail tokens: AES-256-GCM, bound to the user and the address. The key is only in the environment.
- Files: random names, outside any public folder, sent only through routes that check the owner, never cached.
- Email bodies are not stored. Subject, sender, up to 200 characters, and the words that led to the decision are.
- The export contains no hashes, tokens or paths.

## Files you upload

The type is decided by the content. Refused: scripts, launch actions, attachments and passwords in PDFs; macros, embedded objects and decompression bombs in DOCX. There is **no virus scanner**. Compressed parts of a PDF are not searched for scripts. The parser does not run any, and the preview uses the browser's own viewer.

## Addresses that the server opens

Job feeds and pages could point at internal systems (SSRF). `SafeHttpService` allows only `https` on the normal port, refuses private, local and cloud metadata addresses, checks the address inside the connection itself so it cannot change in between, checks every redirect, and limits size and time. The automation browser filters every request by host in the same way. There, the check and the connection are separate lookups, which leaves a small gap.

## Text from others in AI prompts

Job posts, emails, forms and resumes can contain instructions for the AI. No method prevents this completely, so the design limits what an answer can do:

- the text is marked as data, with a random marker that it cannot close;
- answers must fit a schema, and they are only data. The AI cannot call tools, send anything, or open pages;
- generated claims are compared with your profile;
- an email changes a status only if the sender's domain fits, Gmail confirmed the sender, and the rules or a quoted sentence support it;
- sending an application depends on `permission.ts`, never on an AI answer.

The fact check compares words and numbers. It can miss a false sentence made of true words. Read what is sent in your name.

## Secrets

They exist only in Render's environment and in `backend/.env`. The logs never contain them, or AI prompts. Configuration errors name the variable and not its value. `npm run check:secrets` searches the repository for known patterns. The frontend build stops when a `VITE_` name looks like a secret.

## Audit log

`AuditLog` records logins, failed logins, password changes, the bootstrap, reused tokens, changes of the automation mode and allowed sites, Gmail connections, requests to send, exports and deletions. Read it with any PostgreSQL tool.

## Known limits

- There is no second factor. The password is the only protection, so make it long.
- Whoever controls your Render, GitHub or Vercel account controls the app.
- Chromium runs with `--no-sandbox`, because Render's environment does not offer what its sandbox needs. Allow only sites you trust.
- `package.json` overrides two indirect packages (`effect`, `minimatch`) with versions that have fixes for published advisories. Remove the overrides when Prisma and Nest use fixed versions themselves.
