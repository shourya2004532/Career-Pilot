import type { Page } from 'playwright';
import { KEY_ATTRIBUTE } from './form-analyzer.js';
import { matchOption } from './questions.js';

export interface FillAnswer {
  key: string;
  label: string;
  fieldType: string;
  options: string[];
  answer: string | null;
}

export interface UploadFile { name: string; mimeType: string; buffer: Buffer }

const attr = (key: string) => `[${KEY_ATTRIBUTE}="${key.replace(/["\\]/g, '\\$&')}"]`;

/** Puts the answers into the form and reads them back. Returns the labels of fields that did not keep their value. */
export async function fillForm(page: Page, answers: FillAnswer[], files: { resume: UploadFile | null; coverLetter: UploadFile | null }): Promise<string[]> {
  const failed: string[] = [];
  for (const a of answers) {
    const field = page.locator(attr(a.key));
    if (a.fieldType === 'file') {
      const file = a.answer === 'cover-letter' ? files.coverLetter : a.answer === 'resume' ? files.resume : null;
      if (!file) continue;
      await field.first().setInputFiles(file);
      if ((await field.first().evaluate((el) => (el as HTMLInputElement).files?.length ?? 0)) !== 1) failed.push(a.label);
      continue;
    }
    const value = a.answer?.trim();
    if (!value) continue;
    switch (a.fieldType) {
      case 'select': {
        const option = matchOption(value, a.options);
        if (!option) { failed.push(a.label); break; }
        await field.first().selectOption({ label: option });
        const chosen = await field.first().evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.text.trim() ?? '');
        if (chosen !== option) failed.push(a.label);
        break;
      }
      case 'radio':
      case 'checkboxes':
        for (const part of a.fieldType === 'radio' ? [value] : value.split('\n')) {
          const option = matchOption(part, a.options);
          const index = option ? a.options.indexOf(option) : -1;
          if (index < 0) { failed.push(a.label); continue; }
          await field.nth(index).check({ force: true });
          if (!(await field.nth(index).isChecked())) failed.push(a.label);
        }
        break;
      case 'checkbox':
        await field.first().setChecked(/^yes$/i.test(value), { force: true });
        break;
      default:
        await field.first().fill(value);
        if ((await field.first().inputValue()).trim() !== value) failed.push(a.label);
    }
  }
  return failed;
}

/** The browser's own validation, asked before anything is sent. */
export async function invalidFields(page: Page): Promise<string[]> {
  return page.evaluate((attribute) => {
    const first = document.querySelector(`[${attribute}]`);
    const form = first?.closest('form');
    if (!form) return ['The form is no longer on the page'];
    return [...form.querySelectorAll<HTMLInputElement>('input,select,textarea')]
      .filter((el) => !el.checkValidity())
      .map((el) => (el.labels?.[0]?.innerText ?? el.name ?? el.id).replace(/\s+/g, ' ').trim().slice(0, 120));
  }, KEY_ATTRIBUTE);
}
