import { containsPhrase, normalize } from '../common/text.js';
import type { ApplicationStatus, EmailClassification } from '../generated/prisma/enums.js';

export interface EmailInput { subject: string; fromName: string | null; fromAddress: string; text: string }
export interface Classified { classification: EmailClassification; confidence: number; evidence: string[] }

type Rule = [EmailClassification, RegExp, 'strong' | 'weak'];
const RULES: Rule[] = [
  ['REJECTION', /\b(not|won['’]t|will not|unable to|decided not to) (be )?(mov(e|ing)|proceed(ing)?|progress(ing)?|tak(e|ing)|continu(e|ing)) (forward|ahead|with|your)/i, 'strong'],
  ['REJECTION', /(mov(e|ed|ing)|proceed(ed|ing)?|go(ne|ing)?) (forward|ahead) with (other|another|different) (candidate|applicant)/i, 'strong'],
  ['REJECTION', /(not (been )?(selected|shortlisted|successful)|unsuccessful (on this occasion|at this time)|position has been filled|other candidates whose)/i, 'strong'],
  ['REJECTION', /unfortunately|regret to inform/i, 'weak'],
  ['OFFER', /(pleased|delighted|happy|excited) to (offer you|extend (you )?(an|the) offer)|your offer letter|letter of (offer|appointment)|offer of employment/i, 'strong'],
  ['OFFER', /\bjob offer\b|\boffer letter\b/i, 'weak'],
  ['INTERVIEW', /(invite|inviting|invited) you (to|for) (an? |the |a (first|second|final|virtual|video|phone|telephonic) )?(\w+ )?(interview|technical round|hr round|screening call)/i, 'strong'],
  ['INTERVIEW', /(your |the )?(\w+ )?interview (has been |is |was )?(scheduled|confirmed|booked|rescheduled)|interview (invitation|confirmation|invite)|schedule (an?|your|the) (\w+ )?interview/i, 'strong'],
  ['INTERVIEW', /\b(interview|technical round|hr round|phone screen)\b/i, 'weak'],
  ['ASSESSMENT', /(complete|take|attempt|invited? (you )?to) (the |an? |our |your |this )?(\w+ ){0,3}(assessment|coding (test|challenge)|online test|aptitude test|take-?home|case study)/i, 'strong'],
  ['ASSESSMENT', /(assessment|coding challenge|test) (link|invitation|invite|deadline)|hackerrank|hackerearth|codility|codesignal|testgorilla|mettl|imocha/i, 'strong'],
  ['ASSESSMENT', /\b(assessment|coding test|take-home)\b/i, 'weak'],
  ['APPLICATION_CONFIRMATION', /(thank(s| you) for (applying|your application|submitting your application|your interest in (joining|the)))|(we('ve| have)? |has been |successfully )(received|submitted) (your application)?|application (was |has been |is )?(successfully )?(received|submitted|sent)|successfully applied/i, 'strong'],
  ['RECRUITER_RESPONSE', /(came across|reviewed|impressed by|interested in) your (profile|resume|cv|application|background)|(would|['’]d) (like|love) to (discuss|connect|speak|chat|learn more)|are you (available|open|interested)|share your (updated )?(resume|cv|availability)/i, 'strong'],
  ['RECRUITER_RESPONSE', /update on your application|regarding your application|your application (for|to|with)/i, 'weak'],
];

/** Words that make a message about job alerts or marketing, not about an application. */
const NOISE = /(jobs? (alert|recommendation|digest)|recommended jobs|new jobs (for|match)|jobs you may|similar jobs|jobs? (matching|based on)|people viewed your profile|newsletter|webinar|upgrade (to )?premium|complete your profile)/i;

const ATS_DOMAINS = /(^|\.)(greenhouse(-mail)?\.io|lever\.co|ashbyhq\.com|myworkday(jobs)?\.com|workday\.com|smartrecruiters\.com|icims\.com|jobvite\.com|workablemail\.com|workable\.com|bamboohr\.com|recruitee\.com|teamtailor(-mail)?\.com|taleo\.net|successfactors\.(com|eu)|zohorecruit\.(com|in)|keka\.com|darwinbox\.(com|in)|freshteam\.com|breezy\.hr|hackerrank\.com|hackerearth\.com|codility\.com|codesignal\.com)$/i;
export const domainOf = (address: string): string => address.split('@')[1]?.toLowerCase() ?? '';
export const isAtsSender = (address: string): boolean => ATS_DOMAINS.test(domainOf(address));

/** Cheap test on headers alone. Only messages that pass are opened. */
export function looksRelevant(m: { subject: string; fromAddress: string; fromName: string | null; snippet: string }, companies: string[]): boolean {
  if (NOISE.test(m.subject)) return false;
  if (isAtsSender(m.fromAddress)) return true;
  const sender = normalize(`${m.fromName ?? ''} ${domainOf(m.fromAddress).replace(/[.-]/g, ' ')} ${m.subject}`);
  if (companies.some((c) => containsPhrase(sender, coreName(c)))) return true;
  return RULES.some(([, re]) => re.test(`${m.subject}\n${m.snippet}`));
}

export function classifyByRules(m: EmailInput): Classified {
  const text = `${m.subject}\n${m.text.slice(0, 8000)}`;
  if (NOISE.test(m.subject)) return { classification: 'OTHER', confidence: 0.9, evidence: [] };
  const hits = RULES.flatMap(([classification, re, strength]) => {
    const match = re.exec(text);
    return match ? [{ classification, strength, quote: quote(text, match.index, match[0].length) }] : [];
  });
  const strong = [...new Set(hits.filter((h) => h.strength === 'strong').map((h) => h.classification))];
  const evidence = (c: EmailClassification) => hits.filter((h) => h.classification === c).map((h) => h.quote).slice(0, 3);
  const result = (classification: EmailClassification, confidence: number): Classified => ({ classification, confidence, evidence: evidence(classification) });

  // Rejections often thank the applicant first, so that pair is not a contradiction.
  // Confirmations describe later steps ("we may invite you to an interview"), so those two stay unsure together.
  const others = strong.filter((c) => c !== 'APPLICATION_CONFIRMATION' && c !== 'RECRUITER_RESPONSE');
  if (others.length === 1) {
    const only = others[0];
    if (only === 'REJECTION') return result('REJECTION', 0.95);
    if (strong.includes('APPLICATION_CONFIRMATION') && !RULES.some(([c, re, s]) => c === only && s === 'strong' && re.test(m.subject))) return result('APPLICATION_CONFIRMATION', 0.7);
    return result(only, 0.93);
  }
  if (others.length > 1) return result(others.includes('REJECTION') ? 'REJECTION' : others[0], 0.5);
  if (strong.includes('APPLICATION_CONFIRMATION')) return result('APPLICATION_CONFIRMATION', hits.some((h) => h.quote && h.classification === 'REJECTION') ? 0.6 : 0.95);
  if (strong.includes('RECRUITER_RESPONSE')) return result('RECRUITER_RESPONSE', 0.86);
  const weak = hits[0];
  return weak ? result(weak.classification, 0.5) : { classification: 'OTHER', confidence: 0.6, evidence: [] };
}

const quote = (text: string, at: number, length: number) => text.slice(Math.max(0, at - 30), at + length + 50).replace(/\s+/g, ' ').trim().slice(0, 160);

// ------------------------------------------------------------ matching to an application

export interface TrackedApplication { id: string; company: string; title: string; status: ApplicationStatus; externalRef: string | null; createdAt: Date; threadIds: string[] }
export interface EmailMatch { applicationId: string | null; confidence: number; senderVerified: boolean }

const coreName = (company: string): string => normalize(company).replace(/\b(pvt|private|ltd|limited|inc|llc|llp|gmbh|corp|corporation|technologies|technology|software|solutions|india|group)\b/g, '').replace(/\s+/g, ' ').trim() || normalize(company);

export function matchApplication(m: EmailInput & { threadId: string }, apps: TrackedApplication[]): EmailMatch {
  const domain = domainOf(m.fromAddress);
  const site = normalize(domain.replace(/[.-]/g, ' '));
  const joined = domain.replace(/[^a-z0-9]/g, '');
  const head = normalize(`${m.fromName ?? ''} ${m.subject}`);
  const body = normalize(m.text.slice(0, 8000));

  const scored = apps.map((a) => {
    const name = coreName(a.company);
    const fromCompany = containsPhrase(site, name) || (name.length >= 4 && joined.includes(name.replace(/[^a-z0-9]/g, '')));
    let score = 0;
    if (fromCompany || containsPhrase(head, name)) score += 0.6;
    else if (containsPhrase(body, name)) score += 0.45;
    if (containsPhrase(`${head} ${body}`, a.title)) score += 0.3;
    if (a.externalRef && containsPhrase(`${head} ${body}`, a.externalRef)) score += 0.6;
    if (a.threadIds.includes(m.threadId)) score += 0.6;
    return { a, score: Math.min(1, score), fromCompany };
  }).sort((x, y) => y.score - x.score);

  const [best, second] = scored;
  if (!best || best.score < 0.45) return { applicationId: null, confidence: 0, senderVerified: false };
  // Two applications that fit almost equally well mean we do not know which one it is.
  const clear = !second || best.score - second.score >= 0.2;
  return { applicationId: clear ? best.a.id : null, confidence: clear ? best.score : best.score / 2, senderVerified: best.fromCompany || isAtsSender(m.fromAddress) };
}

export const STATUS_FOR: Partial<Record<EmailClassification, ApplicationStatus>> = {
  APPLICATION_CONFIRMATION: 'APPLIED', REJECTION: 'REJECTED', ASSESSMENT: 'ASSESSMENT', INTERVIEW: 'INTERVIEW', OFFER: 'OFFER',
};
export const MIN_CLASS_CONFIDENCE = 0.85;
export const MIN_MATCH_CONFIDENCE = 0.6;
