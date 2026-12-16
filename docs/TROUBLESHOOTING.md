# Troubleshooting

Deployment problems are in DEPLOYMENT.md, step 23. Local problems are in LOCAL_DEVELOPMENT.md, step 17. This page is about using the app.

First look at **Settings**: **Integrations** shows what is set up, and **Background work** shows failed tasks with their reasons.

## Login

| Problem | Do this |
| --- | --- |
| Too many failed logins | Wait 15 minutes |
| Password forgotten | Render Shell: `cd /opt/render/project/src && npm run admin -w backend -- reset-password` |
| Logged out on every device | The password was changed, or an old login token was used again. If it was not you, change the password and look at `AuditLog` |

## Jobs

| Problem | Do this |
| --- | --- |
| "Add at least one role or keyword" | Preferences, Search |
| A source finds jobs, but none are kept | They do not fit your filters. The result of the task (`GET /api/tasks/:id`) counts them by reason. Try fewer filters or other role names |
| "does not exist. Check the name" | Open the company's careers page, select a job, and look at the address. The name is the part after `greenhouse.io/`, `lever.co/` or `ashbyhq.com/` |
| "No structured job data was found" | The page does not publish any. Look for a Greenhouse, Lever or Ashby board behind it, or paste jobs |
| "robots.txt does not allow" | The site does not want this page to be read automatically. Paste jobs |
| "Not scored" for a long time | Settings, Background work. The worker may be off |
| A score looks wrong | Open the job. Each part has its reason. Facts that are missing in the job or in your profile are left out of the score |

## AI

| Problem | Do this |
| --- | --- |
| "waiting for setup" | Set `AICREDITS_API_KEY` and `AICREDITS_MODEL` on the backend |
| "does not list a model called" | Copy the ID exactly from **Find a model** |
| "No price is known" | Enter the price on the AI activity page |
| "returned no text" or "cut off by the output limit" | The model thinks before it answers, or answers at length. Choose another, or raise `AI_MAX_OUTPUT_TOKENS` |
| "rejected the request (HTTP 400)" | The model may not support the endpoint. Set `AICREDITS_API_MODE` to `chat` or `responses`, or choose another |
| "did not match the expected format" often | The model follows instructions poorly. Choose another |
| "The wallet or key budget is empty" | Add balance, or raise the key's budget at AICredits |
| Tasks wait for budget | Raise it on the AI activity page. They continue at once |

## Resumes

| Problem | Do this |
| --- | --- |
| "The file may be a scan" | The PDF contains only pictures. Export it again from Word or Google Docs |
| "scripts, forms or attached files are not accepted" | Print the file to a new PDF |
| Something was read wrongly | Correct it in your profile. The parsed text is only a suggestion |
| A tailored resume leaves out a skill | Add the skill to your profile, if it is true. Only your facts are used |

## Applications

| Problem | Do this |
| --- | --- |
| "You have not allowed automation on ..." | Read the site's terms, then Preferences, Automation |
| "uses a CAPTCHA or bot check" | Apply by hand. CareerPilot does not get around it |
| "The form changed after it was prepared" | Prepare again, and check the new questions |
| "The browser could not start on the server" | DEPLOYMENT.md, step 20. Locally: `npx playwright install chromium` |
| "Did ... receive this application?" | Look for a confirmation email or ask the employer, then answer. CareerPilot will not send it again before that |
| A status cannot be chosen directly | Choose it under "Correct a mistake", and say why |

## Gmail

| Problem | Do this |
| --- | --- |
| It asks to connect again every week | The Google app is in Testing. SETUP_GUIDE.md, part H3 |
| A message is missing | Only messages that look like application mail are read. The first sync covers 30 days |
| A status was not updated | The evidence was not strong enough. Email, **Needs a decision** |
| A wrong status | Email: **Correct**. Application: **Change status**, "Correct a mistake" |
