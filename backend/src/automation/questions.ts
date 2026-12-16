import { normalize } from '../common/text.js';
import type { QuestionCategory } from '../generated/prisma/enums.js';
import { skillKey } from '../matching/skills.js';
import type { FullProfile } from '../profiles/profiles.service.js';

/** These are never worked out or generated. They need the user's own answer, or one the user saved for the same question. */
export const HIGH_IMPACT: ReadonlySet<QuestionCategory> = new Set([
  'SALARY', 'WORK_AUTHORIZATION', 'SPONSORSHIP', 'RELOCATION', 'NOTICE_PERIOD', 'LEGAL', 'DEMOGRAPHIC', 'CONSENT',
]);

/** Checked in order: high-impact patterns come first, so a mixed question is treated as high-impact. */
const RULES: [QuestionCategory, RegExp][] = [
  ['SPONSORSHIP', /sponsor|h-?1b|visa support/i],
  ['WORK_AUTHORIZATION', /authori[sz]ed to work|work authori[sz]ation|right to work|legally (able|allowed|entitled|permitted|eligible)|work permit|\bvisa\b|citizen|nationality|immigration/i],
  ['RELOCATION', /relocat|willing to (move|travel|commute|work (from|in|at|on))|able to (commute|work (from|in|on))|open to (working|travel)|on-?site .*\?|work .*shift/i],
  ['SALARY', /salary|compensation|\bctc\b|\bpay\b|remuneration|\bwage|day rate|hourly rate|expected (package|rate)/i],
  ['NOTICE_PERIOD', /notice period|how soon|when (can|could) you (start|join)|start date|earliest .*(start|join)|availab(le|ility) to (start|join)|date of joining/i],
  ['DEMOGRAPHIC', /gender|\bsex\b|\brace\b|ethnic|disab|veteran|pronoun|sexual|religio|caste|marital|date of birth|\bdob\b|\bage\b|hispanic|latin[oax]/i],
  ['LEGAL', /convict|criminal|felony|misdemeano|background (check|verification)|non-?compete|non-?disclosure|lawsuit|terminated|dismissed from|government official|export control|security clearance|aadha|\bpan\b|passport|social security|\bssn\b|driver.?s licen[cs]e|relative|family member|previously (worked|been employed|applied)|ever (worked|been employed|applied)|conflict of interest|18 years|legal age|drug/i],
  ['CONSENT', /\bi (agree|consent|accept|certify|confirm|acknowledge|declare|understand|have read)\b|consent|terms (and|&) conditions|privacy (policy|notice)|certify that|agree to|acknowledg|opt[ -]?in|sms|text messages|data (processing|protection|retention)/i],
  ['COVER_LETTER', /cover(ing)? letter|motivation letter/i],
  ['RESUME', /resum[eé]|\bcv\b|curriculum/i],
  ['LINK', /linked-?in|github|portfolio|web ?site|personal (site|url|page)|\burl\b/i],
  ['CONTACT', /e-?mail|phone|mobile|contact number|\bcity\b|current location|^location|where are you (based|located)|address|postal|\bzip\b|pin ?code|\bcountry\b|\bstate\b/i],
  ['IDENTITY', /^(full |first |last |middle |given |family |legal |preferred |your )*(name|surname)\b/i],
  ['EDUCATION', /degree|university|college|school|qualification|graduat|\bgpa\b|\bcgpa\b|education|field of study|major/i],
  ['EXPERIENCE', /experience|current (company|employer|title|role|position|job)|years|proficien|familiar/i],
  ['MOTIVATION', /why|tell us|describe|what (interests|excites|motivates|makes)|anything else|additional information|about yourself|interest(ed)? in/i],
];

export function classifyQuestion(label: string, fieldType: string): QuestionCategory {
  const hit = RULES.find(([, re]) => re.test(label))?.[0];
  if (fieldType === 'file') return hit === 'COVER_LETTER' ? 'COVER_LETTER' : hit === 'RESUME' || !hit ? 'RESUME' : 'UNKNOWN';
  return hit ?? 'UNKNOWN';
}

/** The profile's own answer, or null. Null always means "ask", never "probably". */
export function answerFromProfile(label: string, category: QuestionCategory, p: FullProfile): string | null {
  const l = label.toLowerCase();
  const name = p.fullName?.trim().split(/\s+/) ?? [];
  const current = p.experience.find((e) => e.isCurrent) ?? null;
  switch (category) {
    case 'IDENTITY':
      if (/preferred|middle/.test(l)) return null;
      if (/first|given/.test(l)) return name.length >= 2 ? name.slice(0, -1).join(' ') : (name[0] ?? null);
      if (/last|family|surname/.test(l)) return name.length >= 2 ? name.at(-1)! : null;
      return p.fullName;
    case 'CONTACT':
      if (/e-?mail/.test(l)) return p.email;
      if (/phone|mobile|contact number/.test(l)) return p.phone;
      if (/current location|^location|city|where are you/.test(l)) return p.location;
      return null;
    case 'LINK':
      if (/linked-?in/.test(l)) return p.linkedinUrl;
      if (/github/.test(l)) return p.githubUrl;
      if (/portfolio|web ?site|personal/.test(l)) return p.portfolioUrl;
      return null;
    case 'EXPERIENCE': {
      if (/current (company|employer)/.test(l)) return current?.company ?? null;
      if (/current (title|role|position|job)/.test(l)) return current?.title ?? null;
      if (/years/.test(l)) {
        const skill = p.skills.find((s) => l.includes(s.name.toLowerCase()));
        if (skill) return skill.years === null ? null : String(Number(skill.years));
        const general = /^(how many )?(total )?(number of )?years of (total |overall |professional |work |relevant )*experience( do you have)?\??\W*$/.test(l.trim());
        return general && p.yearsExperience !== null ? String(Number(p.yearsExperience)) : null;
      }
      return null;
    }
    case 'EDUCATION': {
      const latest = p.education[0];
      if (!latest) return null;
      if (/university|college|school|institution/.test(l)) return latest.institution;
      if (/field of study|major|discipline/.test(l)) return latest.fieldOfStudy;
      if (/degree|qualification/.test(l)) return latest.degree;
      return null;
    }
    default:
      return null;
  }
}

/** What the profile says about a high-impact topic. Shown beside the empty answer so the user can decide. */
export function suggestionFor(category: QuestionCategory, p: FullProfile): string | null {
  if (category === 'SALARY' && (p.salaryExpectationMin || p.salaryExpectationMax)) {
    return `Your profile says ${[p.salaryExpectationMin, p.salaryExpectationMax].filter(Boolean).join(' to ')} ${p.salaryCurrency} a year.`;
  }
  if (category === 'NOTICE_PERIOD' && p.noticePeriodDays !== null) return `Your profile says ${p.noticePeriodDays} days.`;
  return null;
}

/** Matches an answer to one of the options by exact text, ignoring case and punctuation. */
export function matchOption(answer: string, options: string[]): string | null {
  const want = normalize(answer);
  return options.find((o) => normalize(o) === want) ?? options.find((o) => skillKey(o) === skillKey(answer)) ?? null;
}

const CHOICE = new Set(['select', 'radio', 'combobox']);

/** Why an answer cannot be used as it is, or null when it can. */
export function answerIssue(q: { label: string; fieldType: string; options: string[]; required: boolean; answer: string | null; category: QuestionCategory }): string | null {
  const answer = q.answer?.trim();
  if (q.fieldType === 'combobox' && q.required) return 'This form uses a custom dropdown that CareerPilot cannot fill. Apply by hand.';
  if (q.fieldType === 'unsupported' && q.required) return 'CareerPilot cannot fill this kind of field. Apply by hand.';
  if (!answer) return q.required ? (HIGH_IMPACT.has(q.category) ? 'Only you can answer this.' : 'An answer is needed.') : null;
  if (CHOICE.has(q.fieldType) && q.options.length && !matchOption(answer, q.options)) return `The answer is not one of the choices: ${q.options.slice(0, 8).join(', ')}.`;
  if (q.fieldType === 'checkboxes' && answer.split('\n').some((a) => !matchOption(a, q.options))) return 'One of the chosen answers is not in the list.';
  if (q.fieldType === 'checkbox' && !/^(yes|no)$/i.test(answer)) return 'Answer yes or no.';
  if (q.fieldType === 'number' && !/^-?\d+(\.\d+)?$/.test(answer)) return 'Enter a number.';
  if (q.fieldType === 'email' && !/^\S+@\S+\.\S+$/.test(answer)) return 'Enter an email address.';
  if (q.fieldType === 'url' && !/^https?:\/\/\S+$/i.test(answer)) return 'Enter a web address.';
  if (q.fieldType === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(answer)) return 'Enter a date as YYYY-MM-DD.';
  return null;
}
