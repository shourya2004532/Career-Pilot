import type { Page, Request } from 'playwright';
import { KEY_ATTRIBUTE } from './form-analyzer.js';

export interface SubmissionOutcome {
  status: 'VERIFIED' | 'UNCERTAIN' | 'NOT_SUBMITTED';
  finalUrl: string;
  confirmationText: string | null;
  signals: { confirmationText: boolean; formGone: boolean; urlChanged: boolean; requestAccepted: boolean; requestSent: boolean; errorShown: string | null };
}

const CONFIRMATION = /(thank(s| you) for (applying|your (application|interest|submission))|application (has been |was |is )?(successfully )?(submitted|received|sent|complete)|(received|submitted) your application|successfully (applied|submitted)|your application is on its way)/i;

export const confirmationIn = (text: string): string | null => {
  const m = CONFIRMATION.exec(text);
  if (!m) return null;
  return text.slice(Math.max(0, m.index - 80), m.index + m[0].length + 160).replace(/\s+/g, ' ').trim();
};

/**
 * Clicks submit once and judges the result by what happened afterwards.
 *  - VERIFIED: a new confirmation text, and a second sign such as the form being gone.
 *  - NOT_SUBMITTED: the form is still there and the browser sent nothing, so nothing can have arrived.
 *  - UNCERTAIN: anything else. It is never retried automatically.
 */
export async function submitOnce(page: Page, beforeClick: () => Promise<void>, waitMs = 25_000): Promise<SubmissionOutcome> {
  const startUrl = page.url();
  const bodyText = () => page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  const before = await bodyText();
  const button = page
    .locator('form', { has: page.locator(`[${KEY_ATTRIBUTE}]`) })
    .first()
    .locator('button[type=submit], input[type=submit], button:not([type])')
    .filter({ visible: true });
  const named = button.filter({ hasText: /submit|apply|send/i });
  const target = (await named.count()) ? named.last() : button.last();
  if (!(await target.count())) return outcome('NOT_SUBMITTED', startUrl, null, { errorShown: 'No submit button was found.' });

  const sent: Request[] = [];
  let accepted = false;
  page.on('request', (r) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method())) sent.push(r); });
  page.on('response', (r) => { if (sent.includes(r.request()) && r.status() < 400) accepted = true; });

  await beforeClick();
  await target.click({ noWaitAfter: true });

  const deadline = Date.now() + waitMs;
  let confirmation: string | null = null;
  let formGone = false;
  while (Date.now() < deadline) {
    await page.waitForTimeout(400);
    const text = await bodyText();
    const found = confirmationIn(text);
    confirmation = found && !confirmationIn(before) ? found : null;
    formGone = (await page.locator(`[${KEY_ATTRIBUTE}]`).filter({ visible: true }).count().catch(() => 1)) === 0;
    if (confirmation && (formGone || accepted)) break;
  }
  const url = page.url();
  const signals = {
    confirmationText: Boolean(confirmation), formGone, urlChanged: url !== startUrl, requestAccepted: accepted, requestSent: sent.length > 0,
    errorShown: await page.evaluate(() => {
      const el = [...document.querySelectorAll<HTMLElement>('[role=alert],.error,.field-error,[aria-invalid=true]')].find((e) => e.offsetParent && e.innerText?.trim());
      return el?.innerText.trim().slice(0, 200) ?? null;
    }).catch(() => null),
  };
  if (confirmation && (formGone || signals.urlChanged || accepted)) return outcome('VERIFIED', url, confirmation, signals);
  if (!sent.length && !formGone && !signals.urlChanged) return outcome('NOT_SUBMITTED', url, null, signals);
  return outcome('UNCERTAIN', url, confirmation, signals);
}

function outcome(status: SubmissionOutcome['status'], finalUrl: string, confirmationText: string | null, signals: Partial<SubmissionOutcome['signals']>): SubmissionOutcome {
  return {
    status, finalUrl, confirmationText,
    signals: { confirmationText: false, formGone: false, urlChanged: false, requestAccepted: false, requestSent: false, errorShown: null, ...signals },
  };
}
