# AI cost control

Target: ₹100 to ₹200 a month. This is a goal and not a guaranteed bill.

## Before any request

- **Rules first.** Jobs that fail your filters are dropped without AI. Every other job gets a full score by rules. AI looks only at jobs above **Ask AI about jobs from** (Preferences, Matching).
- **Batches.** Up to five jobs share one request, so your profile is sent once.
- **Short input.** The profile is sent as compact facts without contact details, and long job texts are cut to the lines about requirements.
- **Short output.** For resumes, the AI names line numbers instead of repeating the text.
- **No repeats.** The same question is answered from a cache for 30 days. Equal requests at the same time become one.
- **No AI** for CRUD, filters, dates, statuses, or emails that the rules can read with certainty.

## The budget

1. The price comes from the AICredits catalogue, or you enter it. Without a price, no request is sent, because no limit could be kept.
2. The highest possible cost (all input, plus the full output limit, plus `AI_COST_MULTIPLIER`) is booked before the request. The booking locks the budget row, so requests at the same time cannot pass the limit together.
3. If the booking does not fit, the request is **not sent**. It is recorded as blocked, and you get a notification.
4. Afterwards, the booking is replaced with the real token counts. A failed request that AICredits does not bill costs nothing. After a timeout, the full booking stays, because the request may have been billed.

When the budget is used up: searches, rule scores, tracking, email rules and the calendar continue. AI comparisons wait in the queue and continue when you raise the budget or a new month starts. Letters and resumes are made without AI.

Months begin in your time zone (Settings).

## What can still differ

The count uses the tokens that AICredits reports, but the price is a copy from the last time the model was checked (**Test connection** updates it), and fees are an estimate. **Set a budget on the API key at AICredits too.** That one is exact.

## Example

At ₹10 in and ₹50 out for a million tokens, the largest default request (4,000 in, 800 out) costs about ₹0.09 with the 10% extra. ₹200 then pays for more than 2,000 such requests. At ₹200 in and ₹970 out it is about ₹1.73, or 115 requests. The model decides the bill.

## Settings

| Setting | Where | Default |
| --- | --- | --- |
| Monthly budget, warning level | AI activity page | ₹200, 80% |
| Ask AI about jobs from | Preferences, Matching | 50 |
| `AI_MAX_INPUT_TOKENS`, `AI_MAX_OUTPUT_TOKENS`, `AI_MAX_RETRIES` | Backend environment | 4000, 800, 2 |
| `AI_COST_MULTIPLIER` | Backend environment | 1.1 |

Each retry is a request of its own: it is booked, counted and shown.
