import { describe, expect, it } from 'vitest';
import { canMove, TRANSITIONS } from '../../src/applications/status.js';
import { restrictedPlatform } from '../../src/automation/host-policy.js';
import { type PermissionInput, reasonsAgainst } from '../../src/automation/permission.js';
import { answerFromProfile, answerIssue, classifyQuestion, HIGH_IMPACT } from '../../src/automation/questions.js';
import { confirmationIn } from '../../src/automation/submission.js';
import type { FullProfile } from '../../src/profiles/profiles.service.js';

describe('status transitions', () => {
  it('follows the normal order', () => {
    expect(canMove('READY_TO_APPLY', 'APPLIED')).toBe(true);
    expect(canMove('APPLIED', 'INTERVIEW')).toBe(true);
    expect(canMove('INTERVIEW', 'OFFER')).toBe(true);
  });
  it('refuses to go back from a sent or closed application', () => {
    expect(canMove('APPLIED', 'SAVED')).toBe(false);
    expect(canMove('SAVED', 'OFFER')).toBe(false);
    expect(TRANSITIONS.REJECTED).toEqual([]);
    expect(TRANSITIONS.WITHDRAWN).toEqual([]);
  });
});

describe('platforms', () => {
  it.each(['www.linkedin.com', 'in.indeed.com', 'indeed.co.in', 'www.naukri.com', 'wellfound.com', 'LinkedIn.com:443', 'linkedin.com.'])('%s is restricted', (h) => expect(restrictedPlatform(h)).not.toBeNull());
  it.each(['jobs.lever.co', 'notlinkedin.com', 'linkedin.com.example.org'])('%s is not', (h) => expect(restrictedPlatform(h)).toBeNull());
});

const ok: PermissionInput = {
  automationEnabled: true, mode: 'ASSISTED', automaticConsent: false, approvedByUser: true, action: 'submit', applyUrl: 'https://jobs.example.com/1', hostLevel: 'SUBMIT', status: 'READY_TO_APPLY', hasResume: true,
  openIssues: [], attempts: [], submittedToday: 0, dailyLimit: 5, score: 90, minScore: 80,
};
describe('permission to automate', () => {
  it('allows only when every condition holds', () => expect(reasonsAgainst(ok)).toEqual([]));
  it.each<[string, Partial<PermissionInput>]>([
    ['server switch', { automationEnabled: false }], ['manual mode', { mode: 'MANUAL' }], ['no address', { applyUrl: null }], ['restricted platform', { applyUrl: 'https://www.linkedin.com/jobs/1' }],
    ['site not allowed', { hostLevel: null }], ['fill-only site', { hostLevel: 'FILL' }], ['already applied', { status: 'APPLIED' }], ['verified before', { attempts: ['VERIFIED'] }],
    ['uncertain before', { attempts: ['UNCERTAIN'] }], ['no resume', { hasResume: false }], ['open question', { openIssues: ['x'] }], ['daily limit', { submittedToday: 5 }],
    ['no approval', { approvedByUser: false }], ['automatic without consent', { approvedByUser: false, mode: 'AUTOMATIC' }],
    ['automatic with a low score', { approvedByUser: false, mode: 'AUTOMATIC', automaticConsent: true, score: 79 }], ['automatic with no score', { approvedByUser: false, mode: 'AUTOMATIC', automaticConsent: true, score: null }],
  ])('blocks: %s', (_, change) => expect(reasonsAgainst({ ...ok, ...change }).length).toBeGreaterThan(0));
  it('allows automatic mode with consent and a strong match', () => expect(reasonsAgainst({ ...ok, approvedByUser: false, mode: 'AUTOMATIC', automaticConsent: true })).toEqual([]));
});

describe('questions', () => {
  it.each([
    ['What is your expected CTC?', 'SALARY'], ['Are you authorized to work in the US?', 'WORK_AUTHORIZATION'], ['Will you now or in the future require sponsorship?', 'SPONSORSHIP'], ['Are you willing to relocate to Pune?', 'RELOCATION'],
    ['Notice period', 'NOTICE_PERIOD'], ['Have you ever been convicted of a felony?', 'LEGAL'], ['Gender', 'DEMOGRAPHIC'], ['I agree to the privacy policy', 'CONSENT'], ['Are you above 18 years?', 'LEGAL'],
  ] as const)('%s needs the user', (label, category) => {
    expect(classifyQuestion(label, 'text')).toBe(category);
    expect(HIGH_IMPACT.has(category)).toBe(true);
  });
  it.each([['First name', 'IDENTITY'], ['Email address', 'CONTACT'], ['LinkedIn profile', 'LINK'], ['Why do you want to join us?', 'MOTIVATION'], ['Favourite colour', 'UNKNOWN']] as const)('%s is %s', (label, category) =>
    expect(classifyQuestion(label, 'text')).toBe(category));

  const profile = { fullName: 'Asha K Rao', email: 'a@b.co', phone: null, yearsExperience: 3, experience: [{ isCurrent: true, company: 'Initrode', title: 'Engineer' }], skills: [{ name: 'Python', years: null }], education: [], linkedinUrl: null } as unknown as FullProfile;
  it('answers only from stated facts', () => {
    expect(answerFromProfile('First name', 'IDENTITY', profile)).toBe('Asha K');
    expect(answerFromProfile('Last name', 'IDENTITY', profile)).toBe('Rao');
    expect(answerFromProfile('Phone', 'CONTACT', profile)).toBeNull();
    expect(answerFromProfile('Current company', 'EXPERIENCE', profile)).toBe('Initrode');
    expect(answerFromProfile('Total years of experience', 'EXPERIENCE', profile)).toBe('3');
    expect(answerFromProfile('Years of experience with Python', 'EXPERIENCE', profile)).toBeNull();
    expect(answerFromProfile('Years of experience with Kafka', 'EXPERIENCE', profile)).toBeNull();
  });
  it('checks answers against the field', () => {
    const q = { label: 'x', options: ['Yes', 'No'], required: true, category: 'UNKNOWN' as const };
    expect(answerIssue({ ...q, fieldType: 'radio', answer: 'yes' })).toBeNull();
    expect(answerIssue({ ...q, fieldType: 'radio', answer: 'maybe' })).toContain('not one of the choices');
    expect(answerIssue({ ...q, fieldType: 'text', options: [], answer: null })).not.toBeNull();
    expect(answerIssue({ ...q, fieldType: 'number', options: [], answer: 'three' })).not.toBeNull();
    expect(answerIssue({ ...q, fieldType: 'combobox', answer: 'Yes' })).toContain('by hand');
    expect(answerIssue({ ...q, fieldType: 'text', options: [], required: false, answer: null })).toBeNull();
  });
});

describe('confirmation text', () => {
  it.each(['Thank you for applying to Acme', 'Your application has been submitted.', 'We have received your application'])('accepts "%s"', (t) => expect(confirmationIn(t)).not.toBeNull());
  it.each(['Submit your application', 'Apply now', 'Thank you for visiting', 'Application deadline: Friday'])('ignores "%s"', (t) => expect(confirmationIn(t)).toBeNull());
});
