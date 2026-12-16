import { describe, expect, it } from 'vitest';
import { parseEmploymentType, parseExperience, parseSalary, parseWorkMode } from '../../src/job-sources/job-facts.js';
import { keyParts, statedSkills } from '../../src/matching/matching.service.js';
import { type Candidate, type JobFacts, locationMatches, rejectReason, roleScore, scoreJob } from '../../src/matching/scoring.js';
import { findSkills } from '../../src/matching/skills.js';

const WEIGHTS = { skills: 35, experience: 25, role: 20, location: 10, salary: 10 };
const job = (o: Partial<JobFacts> = {}): JobFacts => ({
  title: 'Backend Engineer', company: 'Acme', location: 'Bengaluru, India', workMode: null, employmentType: 'FULL_TIME', description: 'Node.js, PostgreSQL, Docker and Kubernetes.',
  salaryMin: 1500000, salaryMax: 2000000, salaryCurrency: 'INR', experienceMin: 2, experienceMax: 4, ...o,
});
const me = (o: Partial<Candidate> = {}): Candidate => ({
  skills: ['Node.js', 'PostgreSQL'], yearsExperience: 3, roles: ['Backend Developer'], keywords: [], locations: ['Bangalore'], workModes: [], employmentTypes: [], salaryMin: 1200000, salaryCurrency: 'INR',
  excludedCompanies: [], excludedKeywords: [], preferredCompanies: [], experienceMin: null, experienceMax: null, ...o,
});

describe('skills', () => {
  it('finds names and aliases as whole words', () => {
    expect(findSkills('We use ReactJS, k8s and Postgres. Java is not JavaScript.')).toEqual(expect.arrayContaining(['React', 'Kubernetes', 'PostgreSQL', 'Java', 'JavaScript']));
    expect(findSkills('JavaScript only')).not.toContain('Java');
    expect(findSkills('C++ and C#')).toEqual(expect.arrayContaining(['C++', 'C#']));
  });
  it('does not read ordinary words as skills', () => {
    const found = findSkills('Go to the rest of the team, express yourself and excel in spring.');
    for (const s of ['Go', 'REST APIs', 'Express', 'Excel', 'Spring']) expect(found).not.toContain(s);
    expect(findSkills('Skills: Go, REST, Express')).toEqual(expect.arrayContaining(['Go', 'REST APIs', 'Express']));
  });
});

describe('score', () => {
  it('uses the configured weights', () => {
    const r = scoreJob(job(), me(), WEIGHTS);
    expect(r.breakdown.skills.score).toBe(50);
    expect(r.breakdown.experience.score).toBe(100);
    expect(r.breakdown.role.score).toBe(100);
    expect(r.breakdown.location.score).toBe(100);
    expect(r.breakdown.salary.score).toBe(100);
    expect(r.score).toBe(Math.round(0.35 * 50 + 25 + 20 + 10 + 10));
    expect(r.matchedSkills.sort()).toEqual(['Node.js', 'PostgreSQL']);
    expect(r.missingSkills.sort()).toEqual(['Docker', 'Kubernetes']);
    expect(scoreJob(job(), me(), { skills: 100, experience: 0, role: 0, location: 0, salary: 0 }).score).toBe(50);
  });
  it('leaves unknown facts out instead of scoring them as zero', () => {
    const r = scoreJob(job({ salaryMin: null, salaryMax: null, experienceMin: null, experienceMax: null }), me(), WEIGHTS);
    expect(r.breakdown.salary.score).toBeNull();
    expect(r.breakdown.experience.score).toBeNull();
    expect(r.score).toBe(Math.round((35 * 50 + 20 * 100 + 10 * 100) / 65));
  });
  it('adds a small bonus for preferred companies', () => {
    const [plain, preferred] = [scoreJob(job(), me(), WEIGHTS), scoreJob(job(), me({ preferredCompanies: ['ACME'] }), WEIGHTS)];
    expect(preferred).toMatchObject({ score: plain.score + 5, preferredCompany: true });
  });
  it('counts skills that the experience names', () => {
    const p = { skills: [{ name: 'Python' }], experience: [{ title: 'Engineer', highlights: ['Built APIs in Node.js'] }], projects: [], certifications: [] };
    expect(statedSkills(p as never)).toEqual(['Python', 'Node.js']);
  });
  it('does not compare salaries in different currencies', () => {
    expect(scoreJob(job({ salaryCurrency: 'USD' }), me(), WEIGHTS).breakdown.salary.score).toBeNull();
  });
  it('lowers the score for missing experience and blends the AI view of the role', () => {
    expect(scoreJob(job({ experienceMin: 5, experienceMax: 8 }), me(), WEIGHTS).breakdown.experience.score).toBe(40);
    expect(scoreJob(job(), me(), WEIGHTS, 50).breakdown.role.score).toBe(75);
  });
  it('tells related roles from unrelated ones', () => {
    expect(roleScore('Senior Back-End Developer II', ['Backend Engineer'])).toBe(100);
    expect(roleScore('Sales Engineer', ['Backend Engineer'])!).toBeLessThan(40);
    expect(roleScore('Accountant', ['Backend Engineer'])).toBe(0);
    expect(roleScore('Anything', [])).toBeNull();
  });
  it('knows both names of a city', () => {
    expect(locationMatches('Bengaluru, Karnataka', ['bangalore'])).toBe(true);
    expect(locationMatches('Noida', ['Delhi NCR'])).toBe(true);
    expect(locationMatches('Mumbai', ['Pune'])).toBe(false);
  });
});

describe('filter', () => {
  it.each([
    [job({ company: 'Acme Corp' }), me({ excludedCompanies: ['acme'] }), 'excluded company'],
    [job({ description: 'Rotational night shift' }), me({ excludedKeywords: ['night shift'] }), 'excluded keyword'],
    [job({ title: 'Accountant' }), me(), 'different role'],
    [job({ workMode: 'ONSITE' }), me({ workModes: ['REMOTE'] }), 'work mode'],
    [job({ employmentType: 'INTERNSHIP' }), me({ employmentTypes: ['FULL_TIME'] }), 'employment type'],
    [job({ location: 'Berlin' }), me(), 'location'],
    [job({ experienceMin: 12 }), me(), 'experience'],
    [job({ salaryMax: 500000 }), me(), 'salary'],
    [job({ experienceMin: 4, experienceMax: 6 }), me({ experienceMax: 3 }), 'experience'],
    [job({ experienceMin: 0, experienceMax: 1 }), me({ experienceMin: 2 }), 'experience'],
  ])('rejects case %#', (j, c, reason) => expect(rejectReason(j, c)).toBe(reason));
  it('keeps jobs with unknown facts', () => {
    expect(rejectReason(job({ location: null, workMode: null, employmentType: null, salaryMax: null, experienceMin: null }), me({ workModes: ['REMOTE'], employmentTypes: ['FULL_TIME'] }))).toBeNull();
  });
});

describe('facts in job text', () => {
  it.each([
    ['3-5 years of experience', { min: 3, max: 5 }], ['5+ years experience', { min: 5, max: null }], ['Minimum 2 yrs of relevant experience', { min: 2, max: null }],
    ['Freshers welcome', { min: 0, max: 1 }], ['Founded 10 years ago', { min: null, max: null }],
  ])('%s', (text, want) => expect(parseExperience(text)).toEqual(want));
  it.each([
    ['CTC 12-18 LPA', { min: 1200000, max: 1800000, currency: 'INR' }], ['₹15,00,000 - ₹20,00,000 a year', { min: 1500000, max: 2000000, currency: 'INR' }],
    ['$120k–$150k', { min: 120000, max: 150000, currency: 'USD' }], ['$40 - $60 per hour', { min: null, max: null, currency: null }], ['Competitive pay', { min: null, max: null, currency: null }],
  ])('%s', (text, want) => expect(parseSalary(text)).toEqual(want));
  it('reads work mode and employment type', () => {
    expect(parseWorkMode('Hybrid, remote two days')).toBe('HYBRID');
    expect(parseWorkMode('This is not a remote role')).toBeNull();
    expect(parseEmploymentType('Full-time')).toBe('FULL_TIME');
    expect(parseEmploymentType('Summer Internship')).toBe('INTERNSHIP');
    expect(parseEmploymentType('International sales')).toBeNull();
  });
  it('keeps the useful lines of a long description', () => {
    const text = [...Array(50).fill('We are a fun company with snacks.'), 'Requirements: Node.js'].join('\n');
    expect(keyParts(text, 200)).toContain('Requirements: Node.js');
    expect(keyParts(text, 200).length).toBeLessThanOrEqual(200);
  });
});
