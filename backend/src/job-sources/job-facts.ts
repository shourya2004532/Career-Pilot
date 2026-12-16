import type { EmploymentType, WorkMode } from '../generated/prisma/enums.js';

/** Reads stated facts out of job text. Returns null when the text does not say. */

export function parseExperience(text: string): { min: number | null; max: number | null } {
  const years = String.raw`(?:\+\s*)?(?:years?|yrs?)`;
  const range = new RegExp(String.raw`(\d{1,2})\s*(?:\+\s*)?(?:-|–|—|to)\s*(\d{1,2})\s*${years}`, 'i').exec(text);
  if (range) {
    const [min, max] = [Number(range[1]), Number(range[2])];
    if (min <= max && max <= 40) return { min, max };
  }
  const single = new RegExp(String.raw`(?:(?:minimum|min\.?|at least)(?: of)?\s*)?(\d{1,2})\s*(\+)?\s*(?:years?|yrs?)(?:['’]s?)?\s*(?:\+\s*)?(?:of\s+)?(?:[\w-]+\s+){0,4}?(?:experience|exp\b)`, 'i').exec(text);
  if (single && Number(single[1]) <= 40) return { min: Number(single[1]), max: null };
  if (/\b(freshers?|entry[- ]level|new grad(uate)?s?|no (prior )?experience)\b/i.test(text)) return { min: 0, max: 1 };
  return { min: null, max: null };
}

const SYMBOL: Record<string, string> = { '₹': 'INR', rs: 'INR', inr: 'INR', $: 'USD', usd: 'USD', '€': 'EUR', eur: 'EUR', '£': 'GBP', gbp: 'GBP' };

export interface Salary { min: number | null; max: number | null; currency: string | null }

/** Yearly figures only. Monthly or hourly pay is ignored rather than guessed at. */
export function parseSalary(text: string): Salary {
  const none: Salary = { min: null, max: null, currency: null };
  const lpa = /(\d{1,3}(?:\.\d{1,2})?)\s*(?:l|lakhs?|lacs?)?\s*(?:-|–|—|to)\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:lpa|l\.p\.a|lakhs?(?: per annum| p\.?a\.?)?|lacs?(?: per annum| p\.?a\.?)?)\b/i.exec(text);
  if (lpa) return { min: Math.round(Number(lpa[1]) * 100_000), max: Math.round(Number(lpa[2]) * 100_000), currency: 'INR' };
  const m = /(₹|rs\.?|inr|usd|eur|gbp|\$|€|£)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:-|–|—|to)\s*(?:₹|rs\.?|inr|usd|eur|gbp|\$|€|£)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?([^.\n]{0,30})/i.exec(text);
  if (!m) return none;
  if (/\b(hour|hr|month|week|day|mo)\b/i.test(m[6] ?? '')) return none;
  const value = (raw: string, k: string | undefined) => Number(raw.replace(/,/g, '')) * (k ? 1000 : 1);
  const [min, max] = [value(m[2], m[3] ?? m[5]), value(m[4], m[5])];
  if (min < 10_000 || max < min || max > 2_000_000_000) return none;
  return { min: Math.round(min), max: Math.round(max), currency: SYMBOL[m[1].toLowerCase().replace('.', '')] ?? null };
}

export function parseWorkMode(...parts: (string | null | undefined)[]): WorkMode | null {
  const text = parts.filter(Boolean).join(' ').toLowerCase();
  if (/\bhybrid\b/.test(text)) return 'HYBRID';
  if (/\bremote\b|work from home|\bwfh\b|\banywhere\b|\bworldwide\b/.test(text) && !/not (a )?remote|no remote/.test(text)) return 'REMOTE';
  if (/\bon-?\s?site\b|in[- ]office/.test(text)) return 'ONSITE';
  return null;
}

export function parseEmploymentType(...parts: (string | null | undefined)[]): EmploymentType | null {
  const text = parts.filter(Boolean).join(' ').toLowerCase().replace(/[_-]/g, ' ');
  if (/\bintern(ship)?s?\b/.test(text)) return 'INTERNSHIP';
  if (/\b(contract(or)?|freelance|fixed term)\b/.test(text)) return 'CONTRACT';
  if (/\bpart ?time\b/.test(text)) return 'PART_TIME';
  if (/\b(temporary|temp|seasonal)\b/.test(text)) return 'TEMPORARY';
  if (/\b(full ?time|permanent|regular)\b/.test(text)) return 'FULL_TIME';
  return null;
}

export const parseDateOrNull = (v: string | number | null | undefined): Date | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
