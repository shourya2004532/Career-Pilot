import type { FullProfile } from '../profiles/profiles.service.js';
import { findSkills, skillKey } from '../matching/skills.js';
import { containsPhrase, normalize } from '../common/text.js';

/** Everything the user has stated about themselves, as one normalized text. */
export function profileText(p: FullProfile): string {
  return normalize([
    p.fullName, p.headline, p.summary, p.location, p.yearsExperience?.toString(), ...p.achievements, ...p.skills.map((s) => s.name),
    ...p.experience.flatMap((e) => [e.title, e.company, e.location, e.startDate, e.endDate, ...e.highlights]),
    ...p.projects.flatMap((x) => [x.name, x.description, ...x.technologies, ...x.highlights]),
    ...p.education.flatMap((e) => [e.institution, e.degree, e.fieldOfStudy, e.grade, e.description, e.startDate, e.endDate]),
    ...p.certifications.flatMap((c) => [c.name, c.issuer, c.issuedOn]),
  ].filter(Boolean).join(' \n '));
}

/**
 * Looks for claims in generated text that the profile does not support: skills, figures,
 * capitalised names and seniority. `context` holds what may be named without being a claim,
 * such as the job's company and title. Used to reject AI text, so it leans towards rejecting.
 */
export function unsupportedClaims(text: string, profile: FullProfile, context: string[] = []): string[] {
  const facts = profileText(profile);
  const allowed = normalize(context.join(' \n '));
  const known = new Set(profile.skills.map((s) => skillKey(s.name)));
  const problems = new Set<string>();

  for (const skill of findSkills(text)) {
    if (!known.has(skillKey(skill)) && !containsPhrase(facts, skill) && !containsPhrase(allowed, skill)) problems.add(skill);
  }
  for (const [figure] of text.matchAll(/\d+(?:[.,]\d+)*\s?(?:%|\+)?/g)) {
    const digits = figure.replace(/[^\d.,]/g, '').replace(/[.,]$/, '');
    if (!containsPhrase(facts, digits) && !containsPhrase(allowed, digits)) problems.add(figure.trim());
  }
  // Capitalised words that do not start a sentence are usually names of companies, products or schools.
  for (const m of text.matchAll(/(?<![.!?:]\s)(?<!^)(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}.+#]*(?:\s\p{Lu}[\p{L}\p{N}.+#]*)*/gmu)) {
    for (const word of m[0].replace(/[.]+$/, '').split(/\s+/)) {
      if (word === 'I' || COMMON.has(word)) continue;
      if (!containsPhrase(facts, word) && !containsPhrase(allowed, word)) problems.add(word);
    }
  }
  for (const m of text.matchAll(/\b(certified|award[- ]winning|led a team|managed a team|phd|master'?s|bachelor'?s|fluent)\b/gi)) {
    if (!containsPhrase(facts, m[0].replace(/'s$/i, ''))) problems.add(m[0]);
  }
  return [...problems];
}

const COMMON = new Set(['Dear', 'Hiring', 'Manager', 'Team', 'Sincerely', 'Regards', 'Best', 'Kind', 'Thank', 'Thanks', 'Hello', 'Yours', 'My', 'The', 'In', 'At', 'As', 'With', 'This', 'These', 'English', 'API', 'APIs', 'UI', 'UX']);
