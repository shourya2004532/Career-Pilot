# Application automation

## Read this first

Most job platforms forbid automated applications. Applying against a site's terms can cost you your account there. CareerPilot therefore opens no form until you allow that exact site, and some platforms can never be allowed.

| Platform | Search | Apply | Reason |
| --- | --- | --- | --- |
| LinkedIn | No | No | Its [User Agreement](https://www.linkedin.com/legal/user-agreement) and [help page](https://www.linkedin.com/help/linkedin/answer/a1341387) prohibit bots and automation |
| Indeed | No | No | Its [terms](https://www.indeed.com/legal) prohibit automating the application process |
| Naukri | No | No | No public jobs API; its terms restrict automated access |
| Wellfound | No | No | No public jobs API was found. Treated as restricted |
| Glassdoor, ZipRecruiter | No | No | Their terms prohibit automated access |
| Greenhouse, Lever, Ashby boards | Yes, with their public APIs | Only if you allow the site | Reading published jobs is what the APIs are for. Their forms often have a bot check, which stops CareerPilot |
| Adzuna | Yes, with your own key | No | It links to other sites |
| RSS feeds, career pages | Yes, if `robots.txt` allows it | Only if you allow the site | |

This reflects what was read on 16 December 2026, partly from summaries by others. Terms change, so check them yourself. The list is in `backend/src/automation/host-policy.ts`.

Jobs from restricted platforms can be pasted in with **Add a job**. Matching, tailoring, letters and tracking then work as usual.

## Modes

| Mode | CareerPilot does | You do |
| --- | --- | --- |
| Manual | Chooses a resume, writes a letter | Apply on the site, set the status to Applied |
| Assisted | Also reads the form and drafts answers. Fills and sends it after you approve | Answer open questions, check everything, press **Send application** |
| Automatic | Also starts by itself for strong matches | Answer what only you can answer |

## What must be true before a form is sent

`automation/permission.ts` checks all of this when you press the button, when the task starts, and once more just before the click:

1. `AUTOMATION_ENABLED` is `true`.
2. The mode is not manual.
3. The platform is not restricted.
4. You allowed this host with **Fill and send**, and confirmed that you checked its terms.
5. The application was not sent or closed.
6. No earlier attempt was verified, and none is uncertain.
7. A resume is chosen.
8. Every required question has a valid answer.
9. The daily limit is not reached.
10. You approved this application, or automatic mode has your consent and the score is high enough.

## Questions

| Kind | Where the answer comes from |
| --- | --- |
| Name, contact, links, current job, total years, education | Your profile, or empty |
| Motivation and experience | AI, from your profile facts, checked for unsupported claims |
| **Salary, work permission, sponsorship, relocation, notice period, legal, demographic, consent** | **Only you**, or an answer that you saved for exactly the same question |
| Anything else | AI if your facts support an answer, otherwise you |

A question that mixes kinds counts as the strictest one. If the AI sees a personal question that the rules missed, the answer is left to you. An answer to a choice must equal one of the choices.

## Sending and proof

1. The form is opened and compared with the one you approved. If a question changed, it stops.
2. The fields are filled and read back, and the browser's own validation is asked.
3. A picture is saved.
4. "Sending" is stored in the database **before** the click.
5. The result is judged by what happens next:

| Result | When | What follows |
| --- | --- | --- |
| Sent and confirmed | A new confirmation text, **and** the form is gone, the address changed, or the server accepted the data | Status **Applied**, with the text and a picture as evidence |
| Not sent | The form is still there, and the browser sent nothing | **Pending review**. You can try again |
| Not certain | Anything else, including a crash after the click | **Pending review**. No new attempt until you say whether it arrived |

A click is never counted as proof, and an uncertain attempt is never repeated. The database refuses a second open attempt.

## It stops for a person when

the page has a CAPTCHA or bot check, a login, a one-time code, several steps, a custom dropdown that is required, a changed form, a closed job, or a redirect to another site. CareerPilot does not try to get around any of these. It also does not pretend to be a normal browser.

## Limits

- One-page forms only.
- Custom dropdowns are not filled.
- The confirmation texts are English. Other languages end as "Not certain".
- There is no way to take over the browser on the server. When CareerPilot stops, you finish on the site yourself.

## Trying it safely

`npm run test:e2e` and `backend/test/integration/applications.test.ts` use a stand-in for an employer's site (`backend/test/helpers/mock-servers.ts`) with normal, changed, silent, refusing, crashing, CAPTCHA, login and multi-step forms. No test contacts a real site.
