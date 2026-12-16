import { clamp, containsPhrase, normalize, uniq } from '../common/text.js';
import type { EmploymentType, WorkMode } from '../generated/prisma/enums.js';
import { findSkills, skillKey } from './skills.js';

export interface JobFacts {
  title: string;
  company: string;
  location: string | null;
  workMode: WorkMode | null;
  employmentType: EmploymentType | null;
  description: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  experienceMin: number | null;
  experienceMax: number | null;
}

export interface Candidate {
  skills: string[];
  /** Null when the user has not said. It is never worked out from dates. */
  yearsExperience: number | null;
  roles: string[];
  keywords: string[];
  locations: string[];
  workModes: WorkMode[];
  employmentTypes: EmploymentType[];
  salaryMin: number | null;
  salaryCurrency: string;
  excludedCompanies: string[];
  excludedKeywords: string[];
  preferredCompanies: string[];
  /** The range of experience a job may ask for, in years. */
  experienceMin: number | null;
  experienceMax: number | null;
}

export interface Weights { skills: number; experience: number; role: number; location: number; salary: number }
export type Category = keyof Weights;

/** A null score means there was not enough information, and the category is left out of the total. */
export interface CategoryScore { score: number | null; note: string }
export type Breakdown = Record<Category, CategoryScore>;

export interface MatchResult {
  score: number;
  breakdown: Breakdown;
  matchedSkills: string[];
  missingSkills: string[];
  preferredCompany: boolean;
}

export const PREFERRED_COMPANY_BONUS = 5;

// ------------------------------------------------------------ roles

const ROLE_SYNONYMS: Record<string, string> = {
  developer: 'engineer', programmer: 'engineer', sde: 'engineer', swe: 'engineer', dev: 'engineer', engineering: 'engineer',
  'front-end': 'frontend', 'back-end': 'backend', 'full-stack': 'fullstack', ui: 'frontend', analytics: 'analyst', mgr: 'manager', pm: 'manager',
};
const ROLE_NOISE = new Set([
  'senior', 'sr', 'junior', 'jr', 'lead', 'staff', 'principal', 'associate', 'intern', 'trainee', 'i', 'ii', 'iii', 'iv', '1', '2', '3', 'the', 'and', 'of', 'for', 'in', 'a',
  'remote', 'hybrid', 'onsite', 'm', 'f', 'd', 'w', 'india', 'fulltime', 'level', 'entry', 'mid', 'software',
]);

export function roleTokens(title: string): string[] {
  const joined = title.toLowerCase().replace(/front[\s-]?end/g, 'frontend').replace(/back[\s-]?end/g, 'backend').replace(/full[\s-]?stack/g, 'fullstack');
  const all = normalize(joined.replace(/[-/&]/g, ' ')).split(' ').filter(Boolean).map((t) => ROLE_SYNONYMS[t] ?? t);
  const core = uniq(all.filter((t) => !ROLE_NOISE.has(t)));
  return core.length ? core : uniq(all);
}

export function roleScore(title: string, roles: string[]): number | null {
  if (!roles.length) return null;
  const have = roleTokens(title);
  return Math.max(...roles.map((role) => {
    const want = roleTokens(role);
    const shared = want.filter((t) => have.includes(t)).length;
    if (!want.length || !have.length) return 0;
    const coverage = shared / want.length;
    // A shared "engineer" alone says little when the role names a field as well.
    const onlyGeneric = shared > 0 && want.length > 1 && want.filter((t) => have.includes(t)).every((t) => ['engineer', 'manager', 'analyst', 'designer'].includes(t));
    return Math.round((onlyGeneric ? 0.35 : 1) * (80 * coverage + 20 * (shared / have.length)));
  }));
}

// ------------------------------------------------------------ places

const PLACE_ALIASES: string[][] = [
  ['bengaluru', 'bangalore'], ['mumbai', 'bombay'], ['gurugram', 'gurgaon'], ['chennai', 'madras'], ['kolkata', 'calcutta'], ['pune', 'poona'],
  ['thiruvananthapuram', 'trivandrum'], ['kochi', 'cochin'], ['mysuru', 'mysore'], ['delhi ncr', 'ncr', 'new delhi', 'delhi', 'noida', 'gurugram', 'gurgaon', 'faridabad', 'ghaziabad'],
  ['united states', 'usa', 'us'], ['united kingdom', 'uk'],
];
const placeForms = (place: string): string[] => {
  const p = normalize(place);
  const groups = PLACE_ALIASES.filter((g) => (g[0] === 'delhi ncr' ? ['delhi ncr', 'ncr'].includes(p) : g.includes(p)));
  return uniq([p, ...groups.flat()]);
};
const wantsRemote = (c: Candidate) => c.workModes.includes('REMOTE') || c.locations.some((l) => /\b(remote|anywhere)\b/i.test(l));

export function locationMatches(location: string | null, wanted: string[]): boolean {
  if (!location) return false;
  const have = normalize(location);
  return wanted.some((w) => placeForms(w).some((form) => containsPhrase(have, form)));
}

// ------------------------------------------------------------ filter

/**
 * Cheap rules that run before anything is stored or sent to AI. Returns why a job is out,
 * or null to keep it. Unknown facts never exclude a job.
 */
export function rejectReason(job: JobFacts, c: Candidate): string | null {
  const company = normalize(job.company);
  if (c.excludedCompanies.some((x) => normalize(x) && containsPhrase(company, x))) return 'excluded company';
  const text = normalize(`${job.title}\n${job.description}`);
  if (c.excludedKeywords.some((k) => containsPhrase(text, k))) return 'excluded keyword';
  if (c.roles.length || c.keywords.length) {
    const byRole = (roleScore(job.title, c.roles) ?? 0) >= 40;
    const byKeyword = c.keywords.some((k) => containsPhrase(normalize(job.title), k)) || (!c.roles.length && c.keywords.some((k) => containsPhrase(text, k)));
    if (!byRole && !byKeyword) return 'different role';
  }
  if (c.workModes.length && job.workMode && !c.workModes.includes(job.workMode)) return 'work mode';
  if (c.employmentTypes.length && job.employmentType && !c.employmentTypes.includes(job.employmentType)) return 'employment type';
  const places = c.locations.filter((l) => !/\b(remote|anywhere)\b/i.test(l));
  if (places.length && job.location && !locationMatches(job.location, places) && !(job.workMode === 'REMOTE' && (wantsRemote(c) || !c.workModes.length))) return 'location';
  if (c.experienceMax !== null && job.experienceMin !== null && job.experienceMin > c.experienceMax) return 'experience';
  if (c.experienceMin !== null && job.experienceMax !== null && job.experienceMax < c.experienceMin) return 'experience';
  if (c.yearsExperience !== null && job.experienceMin !== null && job.experienceMin - c.yearsExperience > 4) return 'experience';
  if (c.salaryMin && job.salaryMax && job.salaryCurrency === c.salaryCurrency && job.salaryMax < c.salaryMin * 0.8) return 'salary';
  return null;
}

// ------------------------------------------------------------ score

export function scoreJob(job: JobFacts, c: Candidate, weights: Weights, aiRole: number | null = null): MatchResult {
  const wanted = findSkills(`${job.title}\n${job.description}`, c.skills);
  const own = new Set(c.skills.map(skillKey));
  const matchedSkills = wanted.filter((s) => own.has(skillKey(s)));
  const missingSkills = wanted.filter((s) => !own.has(skillKey(s)));

  const breakdown: Breakdown = {
    skills: !wanted.length
      ? { score: null, note: 'The job names no skills that CareerPilot recognises.' }
      : !c.skills.length
        ? { score: null, note: 'Your profile has no skills yet.' }
        : { score: Math.round((100 * matchedSkills.length) / wanted.length), note: `${matchedSkills.length} of ${wanted.length} named skills are in your profile.` },
    experience: experienceScore(job, c),
    role: role(job, c, aiRole),
    location: location(job, c),
    salary: salary(job, c),
  };

  let sum = 0;
  let total = 0;
  for (const key of Object.keys(weights) as Category[]) {
    const s = breakdown[key].score;
    if (s === null) continue;
    sum += s * weights[key];
    total += weights[key];
  }
  const company = normalize(job.company);
  const preferredCompany = c.preferredCompanies.some((x) => normalize(x) && containsPhrase(company, x));
  const base = total ? Math.round(sum / total) : 0;
  return { score: clamp(base + (preferredCompany ? PREFERRED_COMPANY_BONUS : 0), 0, 100), breakdown, matchedSkills, missingSkills, preferredCompany };
}

function experienceScore(job: JobFacts, c: Candidate): CategoryScore {
  const { experienceMin: min, experienceMax: max } = job;
  if (min === null && max === null) return { score: null, note: 'The job does not state the experience it needs.' };
  if (c.yearsExperience === null) return { score: null, note: 'Your profile does not state your years of experience.' };
  const asked = max === null ? `${min}+ years` : `${min ?? 0}–${max} years`;
  const years = c.yearsExperience;
  if (min !== null && years < min) return { score: clamp(Math.round(100 - 30 * (min - years)), 0, 100), note: `Asks for ${asked}. You have ${years}.` };
  if (max !== null && years > max) return { score: clamp(Math.round(100 - 10 * (years - max)), 30, 100), note: `Asks for ${asked}. You have ${years}, which is more.` };
  return { score: 100, note: `Asks for ${asked}. You have ${years}.` };
}

function role(job: JobFacts, c: Candidate, aiRole: number | null): CategoryScore {
  const rules = roleScore(job.title, c.roles);
  if (aiRole !== null) {
    const score = rules === null ? aiRole : Math.round((rules + aiRole) / 2);
    return { score, note: rules === null ? 'Based on the AI comparison with your profile.' : 'Average of the title comparison and the AI comparison.' };
  }
  return rules === null ? { score: null, note: 'You have not set any preferred roles.' } : { score: rules, note: 'Title compared with your preferred roles.' };
}

function location(job: JobFacts, c: Candidate): CategoryScore {
  const places = c.locations.filter((l) => !/\b(remote|anywhere)\b/i.test(l));
  if (!places.length && !wantsRemote(c)) return { score: null, note: 'You have not set any preferred locations.' };
  if (job.workMode === 'REMOTE' && wantsRemote(c)) return { score: 100, note: 'Remote, as you prefer.' };
  if (!job.location && !job.workMode) return { score: null, note: 'The job does not state a location.' };
  if (locationMatches(job.location, places)) return { score: 100, note: `${job.location} is one of your locations.` };
  if (job.workMode === 'REMOTE') return { score: 70, note: 'Remote, outside your preferred locations.' };
  return { score: 0, note: `${job.location ?? 'The location'} is not one of your locations.` };
}

function salary(job: JobFacts, c: Candidate): CategoryScore {
  const top = job.salaryMax ?? job.salaryMin;
  if (!top) return { score: null, note: 'The job does not state a salary.' };
  if (!c.salaryMin) return { score: null, note: 'You have not set a minimum salary.' };
  if (job.salaryCurrency !== c.salaryCurrency) return { score: null, note: `The salary is in ${job.salaryCurrency ?? 'another currency'}, so it was not compared.` };
  if (top >= c.salaryMin) return { score: 100, note: 'Reaches your minimum.' };
  return { score: clamp(Math.round(100 - ((c.salaryMin - top) / c.salaryMin) * 250), 0, 100), note: 'Below your minimum.' };
}

export function explain(result: MatchResult): string {
  const notes = (['role', 'skills', 'experience', 'location', 'salary'] as const).filter((k) => result.breakdown[k].score !== null).map((k) => result.breakdown[k].note);
  return notes.join(' ') || 'There is not enough information to compare this job with your profile.';
}
