import { containsPhrase, normalize, uniq } from '../common/text.js';
import { canonicalSkill, findSkills } from '../matching/skills.js';
import { type AiResume, type ParsedResume, parsedResumeSchema } from './resume.schemas.js';

type SectionName = 'summary' | 'experience' | 'education' | 'skills' | 'projects' | 'certifications' | 'achievements' | 'other';

const HEADINGS: [SectionName, RegExp][] = [
  ['summary', /^(professional |career |executive )?(summary|profile|objective)$|^about( me)?$/],
  ['experience', /^((work|professional|employment|relevant|industry) )?(experience|history|employment)$|^internships?( experience)?$/],
  ['education', /^(education|academics?|academic (background|qualifications?)|educational qualifications?)$/],
  ['skills', /^((technical|key|core|professional) )?(skills|competencies|expertise|technologies|tech stack)( (and|&) (tools|technologies))?$/],
  ['projects', /^((academic|personal|key|selected|side) )?projects?$/],
  ['certifications', /^(certifications?|certificates|licenses?( and| &)? certifications?|courses( and certifications)?)$/],
  ['achievements', /^(achievements?|awards?|honou?rs?|accomplishments?)( (and|&) \w+)?$/],
  ['other', /^(languages|interests|hobbies|references|publications|volunteer(ing| experience)?|extracurricular.*|personal details|declaration)$/],
];

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};
const POINT = String.raw`(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s*['’]?\d{2,4}|(?:0?[1-9]|1[0-2])[/.-](?:19|20)\d{2}|(?:19|20)\d{2})`;
const RANGE = new RegExp(String.raw`\(?\s*(${POINT})\s*(?:-|–|—|to|until)\s*(${POINT}|present|current|now|till date|ongoing)\s*\)?`, 'i');
const BULLET = /^\s*[•●▪◦‣·*–-]\s+/;

export function parseDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.toLowerCase().trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return value;
  const numeric = /^(\d{1,2})[/.-](\d{4})$/.exec(value);
  if (numeric) return `${numeric[2]}-${numeric[1].padStart(2, '0')}`;
  const named = /^([a-z]{3})[a-z]*\.?,?\s*['’]?(\d{2,4})$/.exec(value);
  if (named && MONTHS[named[1]]) {
    const y = named[2];
    return `${y.length === 2 ? (Number(y) > 60 ? `19${y}` : `20${y}`) : y}-${MONTHS[named[1]]}`;
  }
  return /^(19|20)\d{2}$/.exec(value)?.[0] ?? null;
}

function splitSections(lines: string[]): Map<SectionName, string[]> {
  const sections = new Map<SectionName, string[]>();
  let current: SectionName | null = null;
  for (const line of lines) {
    const key = line.toLowerCase().replace(/[^a-z& ]/g, '').replace(/\s+/g, ' ').trim();
    const heading = line.length <= 45 && !BULLET.test(line) ? HEADINGS.find(([, re]) => re.test(key))?.[0] : undefined;
    if (heading) {
      current = heading;
      if (!sections.has(heading)) sections.set(heading, []);
    } else if (current) {
      sections.get(current)!.push(line);
    }
  }
  return sections;
}

const firstUrl = (text: string, host: RegExp): string | null => {
  const m = new RegExp(String.raw`(?:https?://)?(?:www\.)?${host.source}[^\s|,;)<>]*`, 'i').exec(text);
  return m ? `https://${m[0].replace(/^https?:\/\//i, '').replace(/[.]+$/, '')}` : null;
};

/** Contact details, skills and simple entries, found by rules alone. Costs nothing and always runs. */
export function parseByRules(text: string): ParsedResume {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const sections = splitSections(lines);
  const top = lines.slice(0, 8);
  const email = /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(text)?.[0] ?? null;
  const phone = /(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,5}\)[\s-]?)?\d[\d\s-]{7,13}\d/.exec(top.join('\n').replace(/\S+@\S+/g, ''))?.[0]?.trim() ?? null;
  const nameLine = top.find((l) => /^[\p{L}][\p{L}.'’ -]{2,50}$/u.test(l) && l.split(/\s+/).length <= 5 && !/resume|curriculum/i.test(l));

  const skillLines = (sections.get('skills') ?? []).join('\n');
  const listed = skillLines
    .split(/[\n,;|•●▪]/)
    .map((item) => item.replace(/^[^:]{0,40}:/, '').trim())
    .filter((i) => i && i.length <= 40 && i.split(/\s+/).length <= 4);

  return parsedResumeSchema.parse({
    contact: {
      fullName: nameLine ?? null, email, phone, location: null,
      linkedinUrl: firstUrl(text, /linkedin\.com\/in\//), githubUrl: firstUrl(text, /github\.com\//), portfolioUrl: null,
    },
    summary: (sections.get('summary') ?? []).join(' ').slice(0, 2000) || null,
    skills: uniq([...findSkills(skillLines), ...listed.map(canonicalSkill), ...findSkills(text)]).slice(0, 100),
    experience: entries(sections.get('experience') ?? [], true).map((e) => ({
      company: e.b || 'Unknown company', title: e.a, location: null, startDate: e.start, endDate: e.end, isCurrent: e.current, highlights: e.body,
    })),
    education: entries(sections.get('education') ?? [], false).map((e) => {
      const school = [e.a, e.b].find((x) => /universit|college|institut|school|academy|iit|nit|iiit/i.test(x)) ?? e.a;
      const degree = [e.a, e.b].find((x) => x && x !== school) ?? null;
      return { institution: school, degree, fieldOfStudy: null, startDate: e.start, endDate: e.end, grade: /(?:c?gpa|percentage)[^\d]{0,5}[\d.]+\s*(?:\/\s*\d+|%)?/i.exec(e.body.join(' '))?.[0] ?? null };
    }),
    projects: [],
    certifications: (sections.get('certifications') ?? []).map((l) => l.replace(BULLET, '').slice(0, 200)).filter(Boolean).slice(0, 30)
      .map((name) => ({ name, issuer: null, issuedOn: null })),
  });
}

interface Entry { a: string; b: string; start: string | null; end: string | null; current: boolean; body: string[] }

/** An entry starts at a line with a date range. The rest of that line and one line beside it name the role and the place. */
function entries(lines: string[], wantBullets: boolean): Entry[] {
  const found: Entry[] = [];
  let pending: string | null = null;
  for (const [i, line] of lines.entries()) {
    const range = RANGE.exec(line);
    if (range && !BULLET.test(line)) {
      const rest = line.replace(range[0], ' ').replace(/[\s|,–—-]+$/, '').replace(/^[\s|,–—-]+/, '').trim();
      const next = lines[i + 1];
      const beside = pending ?? (next && !BULLET.test(next) && !RANGE.test(next) && next.length < 100 ? next : '');
      const parts = rest.split(/\s+[|–—-]\s+|\s+at\s+|\s*\|\s*|,\s+/).map((p) => p.trim()).filter(Boolean);
      const [a, b] = parts.length >= 2 ? [parts[0], parts[1]] : pending && rest ? [pending, rest] : [rest || beside, rest ? beside : ''];
      const current = /present|current|now|till|ongoing/i.test(range[2]);
      if (a) found.push({ a: a.slice(0, 200), b: b.slice(0, 200), start: parseDate(range[1]), end: current ? null : parseDate(range[2]), current, body: [] });
      pending = null;
      continue;
    }
    const entry = found.at(-1);
    if (BULLET.test(line)) entry?.body.push(line.replace(BULLET, '').slice(0, 600));
    else {
      pending = line.length < 100 ? line : null;
      if (!wantBullets) entry?.body.push(line);
      else if (entry?.body.length && /^[a-z]/.test(line)) {
        // A wrapped bullet continues on the next line in lower case.
        entry.body.push(`${entry.body.pop()!} ${line}`.slice(0, 600));
        pending = null;
      }
    }
  }
  return found.slice(0, 15).map((e) => ({ ...e, body: e.body.slice(0, 20) }));
}

export const numberedLines = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** Combines the AI's reading with the rules and drops every name that does not occur in the resume. */
export function mergeAiResult(text: string, rules: ParsedResume, ai: AiResume): { parsed: ParsedResume; dropped: string[] } {
  const haystack = normalize(text);
  const lines = numberedLines(text);
  const dropped: string[] = [];
  const grounded = (value: string): boolean => {
    const ok = containsPhrase(haystack, value);
    if (!ok) dropped.push(value);
    return ok;
  };
  const ground = (value: string | null): string | null => (value && grounded(value) ? value : null);
  const pick = (numbers: number[]) => uniq(numbers).flatMap((n) => {
    const line = lines[n - 1]?.replace(BULLET, '').slice(0, 600);
    return line ? [line] : [];
  });

  const parsed = parsedResumeSchema.parse({
    contact: { ...rules.contact, fullName: ground(ai.fullName) ?? rules.contact.fullName, location: ground(ai.location) },
    summary: pick(ai.summaryLines).join(' ') || rules.summary,
    skills: uniq([...ai.skills.filter(grounded).map(canonicalSkill), ...rules.skills]).slice(0, 100),
    experience: ai.experience.filter((e) => grounded(e.company) && grounded(e.title)).map((e) => ({
      company: e.company, title: e.title, startDate: parseDate(e.start), endDate: parseDate(e.end), isCurrent: /present|current/i.test(e.end ?? ''), highlights: pick(e.lines),
    })),
    education: ai.education.filter((e) => grounded(e.institution)).map((e) => ({
      institution: e.institution, degree: ground(e.degree), fieldOfStudy: ground(e.field), startDate: parseDate(e.start), endDate: parseDate(e.end), grade: ground(e.grade),
    })),
    projects: ai.projects.filter((p) => grounded(p.name)).map((p) => ({ name: p.name, technologies: p.tech.filter(grounded), highlights: pick(p.lines) })),
    certifications: ai.certifications.filter((c) => grounded(c.name)).map((c) => ({ name: c.name, issuer: ground(c.issuer), issuedOn: parseDate(c.date) })),
  });
  return { parsed, dropped: uniq(dropped) };
}
