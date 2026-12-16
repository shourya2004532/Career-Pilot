import type { Page } from 'playwright';
import { sha256 } from '../common/crypto.service.js';
import { normalize } from '../common/text.js';

export interface FormField {
  key: string;
  label: string;
  fieldType: 'text' | 'textarea' | 'email' | 'tel' | 'url' | 'number' | 'date' | 'select' | 'radio' | 'checkbox' | 'checkboxes' | 'file' | 'combobox' | 'unsupported';
  options: string[];
  required: boolean;
}

export interface FormAnalysis {
  fields: FormField[];
  /** Reasons to stop. Any blocker ends the automated run. */
  blockers: string[];
  fingerprint: string;
}

export const KEY_ATTRIBUTE = 'data-careerpilot-key';

/**
 * Runs inside the page. It must not use anything from the outer scope, and it reads the
 * form as data only: nothing the page says is treated as an instruction.
 */
function readForm(attribute: string): { fields: FormField[]; blockers: string[] } {
  const blockers: string[] = [];
  const visible = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const textOf = (el: Element | null | undefined): string => ((el as HTMLElement | null)?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  const captcha = 'iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="challenges.cloudflare"],iframe[src*="arkoselabs"],.g-recaptcha,.h-captcha,.cf-turnstile,[data-sitekey],script[src*="recaptcha/"],script[src*="hcaptcha.com"],script[src*="challenges.cloudflare.com"]';
  if (document.querySelector(captcha)) blockers.push('The page uses a CAPTCHA or bot check.');
  if ([...document.querySelectorAll('input[type=password]')].some(visible)) blockers.push('The page asks for a login.');
  if ([...document.querySelectorAll('input[autocomplete="one-time-code"]')].some(visible)) blockers.push('The page asks for a one-time code.');
  if (/\b(no longer accepting|position (has been|is) (filled|closed)|job (is )?(closed|expired|no longer available)|posting has expired)\b/i.test(document.body?.innerText ?? '')) {
    blockers.push('The page says the job is closed.');
  }

  const controlSelector = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),select,textarea';
  const forms = [...document.querySelectorAll('form')].map((f) => ({ f, n: [...f.querySelectorAll(controlSelector)].filter((c) => visible(c) || (c as HTMLInputElement).type === 'file').length }));
  forms.sort((a, b) => b.n - a.n);
  const form = forms[0]?.n ? forms[0].f : null;
  if (!form) return { fields: [], blockers: blockers.length ? blockers : ['No application form was found on the page.'] };

  const buttons = [...form.querySelectorAll('button,input[type=submit]')].filter(visible);
  const names = buttons.map((b) => (b as HTMLInputElement).value || textOf(b));
  if (!names.some((n) => /submit|apply|send/i.test(n)) && names.some((n) => /next|continue|save and/i.test(n))) blockers.push('The form has several steps, which is not supported.');

  const labelOf = (el: HTMLElement): string => {
    const input = el as HTMLInputElement;
    const ids = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
    const own = [...(input.labels ?? [])].map(textOf).join(' ');
    return own || ids.map((id) => textOf(document.getElementById(id))).join(' ').trim() || el.getAttribute('aria-label') || textOf(el.closest('.field,.form-group,.form-field,.application-question,li')?.querySelector('label,legend')) || input.placeholder || el.getAttribute('name') || el.id || '';
  };
  const groupLabel = (el: HTMLElement): string => {
    const set = el.closest('fieldset,[role=radiogroup],[role=group]');
    const ids = (set?.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
    return textOf(set?.querySelector('legend')) || ids.map((id) => textOf(document.getElementById(id))).join(' ').trim() || set?.getAttribute('aria-label') || textOf(el.closest('.field,.form-group,.form-field,.application-question,li')?.querySelector(':scope > label, :scope > legend, :scope > .label')) || '';
  };
  const tidy = (label: string) => label.replace(/\s*(\*|\(required\)|✱)\s*/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
  const starred = (label: string) => /\*|✱|\(required\)/i.test(label);

  const fields: FormField[] = [];
  const groups = new Set<string>();
  const used = new Map<string, number>();
  const uniqueKey = (base: string): string => {
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n ? `${base}#${n + 1}` : base;
  };

  for (const el of [...form.querySelectorAll<HTMLElement>(controlSelector)]) {
    const input = el as HTMLInputElement;
    const type = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : input.type;
    if (input.disabled || input.readOnly) continue;
    if (type !== 'file' && !visible(el) && !(['radio', 'checkbox'].includes(type) && [...(input.labels ?? [])].some(visible))) continue;

    if (type === 'radio' || type === 'checkbox') {
      const members = input.name ? [...form.querySelectorAll<HTMLInputElement>(`input[type=${type}]`)].filter((m) => m.name === input.name) : [input];
      if (type === 'radio' || members.length > 1) {
        const id = `${type}:${input.name}`;
        if (groups.has(id)) continue;
        groups.add(id);
        const key = uniqueKey(input.name || id);
        const label = groupLabel(el) || input.name;
        for (const m of members) m.setAttribute(attribute, key);
        fields.push({
          key, label: tidy(label), fieldType: type === 'radio' ? 'radio' : 'checkboxes', options: members.map((m) => tidy(labelOf(m)) || m.value),
          required: starred(label) || members.some((m) => m.required || m.getAttribute('aria-required') === 'true'),
        });
        continue;
      }
    }
    const raw = labelOf(el);
    const combo = el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list';
    const known = ['text', 'textarea', 'email', 'tel', 'url', 'number', 'date', 'select', 'checkbox', 'file'];
    const key = uniqueKey(el.getAttribute('name') || el.id || tidy(raw));
    el.setAttribute(attribute, key);
    fields.push({
      key, label: tidy(raw), required: input.required || el.getAttribute('aria-required') === 'true' || starred(raw),
      fieldType: (combo ? 'combobox' : type === 'search' ? 'text' : known.includes(type) ? type : 'unsupported') as FormField['fieldType'],
      options: type === 'select' ? [...(el as HTMLSelectElement).options].filter((o) => o.value !== '' && !o.disabled).map((o) => o.text.trim()).slice(0, 300) : [],
    });
  }
  return { fields, blockers };
}

/** Two pages with the same questions and choices have the same fingerprint, so a changed form is noticed before it is sent. */
export const formFingerprint = (fields: FormField[]): string =>
  sha256(JSON.stringify(fields.map((f) => [f.key, normalize(f.label), f.fieldType, f.required, f.options.map(normalize)])));

export async function analyzeForm(page: Page): Promise<FormAnalysis> {
  const { fields, blockers } = await page.evaluate(readForm, KEY_ATTRIBUTE);
  return { fields, blockers, fingerprint: formFingerprint(fields) };
}
