import { describe, expect, it } from 'vitest';
import { classifyByRules, looksRelevant, matchApplication, type TrackedApplication } from '../../src/email/email-rules.js';
import { meetingLink, parseIcs, parseInterviewText } from '../../src/email/interview-rules.js';

const mail = (subject: string, text = '', from = 'jobs@acme.com') => ({ subject, text, fromAddress: from, fromName: 'Acme Hiring', threadId: 't1' });

describe('classification', () => {
  it.each([
    ['Thank you for applying to Acme', 'We have received your application and will review it.', 'APPLICATION_CONFIRMATION'],
    ['Update on your application', 'Thank you for your interest in joining Acme. Unfortunately, we will not be moving forward with your application.', 'REJECTION'],
    ['Your application', 'We have decided to move forward with other candidates.', 'REJECTION'],
    ['Interview invitation - Backend Engineer', 'We would like to invite you to an interview.', 'INTERVIEW'],
    ['Next step', 'Please complete the online assessment within 3 days.', 'ASSESSMENT'],
    ['Congratulations', 'We are pleased to offer you the position of Engineer.', 'OFFER'],
    ['Opportunity', 'I came across your profile and would love to connect.', 'RECRUITER_RESPONSE'],
  ])('%s', (subject, text, want) => {
    const r = classifyByRules(mail(subject, text));
    expect(r.classification).toBe(want);
    expect(r.confidence).toBeGreaterThanOrEqual(0.85);
    expect(r.evidence.length).toBeGreaterThan(0);
  });
  it('is unsure when a confirmation describes later steps', () => {
    const r = classifyByRules(mail('Thank you for applying', 'We received your application. If there is a fit, we will invite you to an interview.'));
    expect(r.classification).toBe('APPLICATION_CONFIRMATION');
    expect(r.confidence).toBeLessThan(0.85);
  });
  it('is unsure about weak wording', () => expect(classifyByRules(mail('Interview tips', 'How to prepare for an interview')).confidence).toBeLessThan(0.85));
  it('ignores job alerts', () => {
    expect(looksRelevant({ ...mail('12 new jobs for you: interview now'), snippet: '' }, ['Acme'])).toBe(false);
    expect(looksRelevant({ ...mail('Lunch on Friday?', '', 'friend@mail.com'), fromName: 'Sam', snippet: 'pizza' }, ['Acme'])).toBe(false);
    expect(looksRelevant({ ...mail('Hello', '', 'no-reply@us.greenhouse-mail.io'), snippet: '' }, [])).toBe(true);
  });
});

const app = (o: Partial<TrackedApplication>): TrackedApplication => ({ id: 'a', company: 'Acme Technologies Pvt Ltd', title: 'Backend Engineer', status: 'APPLIED', externalRef: null, createdAt: new Date(), threadIds: [], ...o });
describe('matching to an application', () => {
  it('matches on company and verifies the sender', () => {
    const r = matchApplication(mail('Your application for Backend Engineer'), [app({}), app({ id: 'b', company: 'Globex' })]);
    expect(r).toMatchObject({ applicationId: 'a', senderVerified: true });
    expect(r.confidence).toBeGreaterThanOrEqual(0.6);
  });
  it('does not choose between two jobs at one company without the title', () => {
    expect(matchApplication(mail('Your application'), [app({}), app({ id: 'b', title: 'Data Analyst' })]).applicationId).toBeNull();
    expect(matchApplication(mail('Your Data Analyst application'), [app({}), app({ id: 'b', title: 'Data Analyst' })]).applicationId).toBe('b');
  });
  it('does not trust an unrelated sender that only names the company', () => {
    const r = matchApplication({ ...mail('Offer from Acme'), fromName: 'HR', fromAddress: 'hr@free-mail.example' }, [app({})]);
    expect(r.senderVerified).toBe(false);
  });
  it('finds nothing for an unknown company', () => expect(matchApplication({ ...mail('Hi'), fromName: 'X', fromAddress: 'x@y.com' }, [app({})]).applicationId).toBeNull());
});

describe('interview times', () => {
  const received = new Date('2026-12-16T06:00:00Z');
  const read = (t: string) => parseInterviewText(t, received, 'Asia/Kolkata');
  it('is certain when date, year, am/pm and zone are stated', () => {
    const r = read('Your interview is on Monday, 21 December 2026 at 3:00 PM IST.')!;
    expect(r.startsAt.toISOString()).toBe('2026-12-21T09:30:00.000Z');
    expect(r.confirmReason).toBeNull();
  });
  it('reads a range and another zone', () => {
    const r = read('December 22, 2026, 10:00 - 10:45 am PST')!;
    expect(r.startsAt.toISOString()).toBe('2026-12-22T18:00:00.000Z');
    expect(r.endsAt.toISOString()).toBe('2026-12-22T18:45:00.000Z');
  });
  it.each([
    ['21 Dec 2026 at 3 PM', /time zone/], ['21 Dec at 3 PM IST', /year/], ['05/01/2027 at 3 PM IST', /day\/month/], ['21 Dec 2026 at 3:00 IST', /am or pm/],
    ['21 Dec 2026 at 3 PM IST or 22 Dec 2026 at 4 PM IST', /more than one/],
  ])('asks about "%s"', (t, why) => expect(read(t)!.confirmReason).toMatch(why));
  it('moves a date without a year into the future', () => expect(read('5 January at 3 PM IST')!.startsAt.getUTCFullYear()).toBe(2027));
  it('returns nothing when there is no time', () => {
    expect(read('We will contact you on 21 December 2026.')).toBeNull();
    expect(read('Looking forward to speaking soon.')).toBeNull();
  });
  it('reads calendar invitations', () => {
    const ics = (s: string) => `BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\n${s}\r\nSUMMARY:Technical Interview\r\nLOCATION:https://meet.google.com/abc-def\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    expect(parseIcs(ics('DTSTART;TZID=Asia/Kolkata:20261221T150000\r\nDTEND;TZID=Asia/Kolkata:20261221T160000'), 'UTC')).toMatchObject({ startsAt: new Date('2026-12-21T09:30:00Z'), confirmReason: null, title: 'Technical Interview' });
    expect(parseIcs(ics('DTSTART:20261221T093000Z'), 'UTC')!.startsAt.toISOString()).toBe('2026-12-21T09:30:00.000Z');
    expect(parseIcs(ics('DTSTART:20261221T150000'), 'Asia/Kolkata')!.confirmReason).not.toBeNull();
    expect(parseIcs(ics('DTSTART:20261221T093000Z').replace('REQUEST', 'CANCEL'), 'UTC')).toBeNull();
  });
  it('finds only known meeting links', () => {
    expect(meetingLink('Join: https://us02web.zoom.us/j/123?pwd=x.')).toBe('https://us02web.zoom.us/j/123?pwd=x');
    expect(meetingLink('https://evilzoom.us.example.com/j/1')).toBeNull();
  });
});
