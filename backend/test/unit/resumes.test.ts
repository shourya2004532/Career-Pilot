import { describe, expect, it } from 'vitest';
import type { FullProfile } from '../../src/profiles/profiles.service.js';
import { unsupportedClaims } from '../../src/resumes/fact-check.js';
import { validateResumeFile } from '../../src/resumes/file-validation.js';
import { mergeAiResult, parseByRules, parseDate } from '../../src/resumes/resume-parser.js';
import { renderResume } from '../../src/resumes/resume-renderer.js';
import { buildContent } from '../../src/resumes/resume.workflows.js';
import { extractResumeText } from '../../src/resumes/text-extraction.js';
import { makeDocx, makePdf, RESUME_LINES } from '../helpers/files.js';

const MAX = 5_000_000;

describe('file validation', () => {
  it('accepts real PDF and DOCX files', async () => {
    expect(validateResumeFile(await makePdf(), MAX).extension).toBe('pdf');
    expect(validateResumeFile(await makeDocx(), MAX).extension).toBe('docx');
  });
  it('judges the content, not the name', () => {
    expect(() => validateResumeFile(Buffer.from('MZ this is a program'), MAX)).toThrow('PDF or DOCX');
    expect(() => validateResumeFile(Buffer.alloc(0), MAX)).toThrow('empty');
    expect(() => validateResumeFile(Buffer.alloc(MAX + 1), MAX)).toThrow('larger');
  });
  it('refuses scripts, also when the name is disguised', async () => {
    const pdf = await makePdf();
    const add = (s: string) => Buffer.concat([pdf, Buffer.from(`\n1 0 obj<<${s}>>endobj\n%%EOF`)]);
    expect(() => validateResumeFile(add('/JavaScript 2 0 R'), MAX)).toThrow('scripts');
    expect(() => validateResumeFile(add('/J#61vaScript 2 0 R'), MAX)).toThrow('scripts');
    expect(() => validateResumeFile(add('/Encrypt 2 0 R'), MAX)).toThrow('password');
  });
  it('refuses macros, other ZIP files and decompression bombs', async () => {
    const macro = await makeDocx(RESUME_LINES, { 'word/vbaProject.bin': 'x' });
    expect(() => validateResumeFile(macro, MAX)).toThrow('macros');
    const docx = await makeDocx();
    const other = Buffer.from(docx.toString('latin1').replaceAll('word/document.xml', 'word/documenX.xml'), 'latin1');
    expect(() => validateResumeFile(other, MAX)).toThrow('not a DOCX');
    const bomb = Buffer.from(docx);
    const entry = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    bomb.writeUInt32LE(4_000_000_000, entry + 24);
    expect(() => validateResumeFile(bomb, MAX)).toThrow('unreasonable');
  });
});

describe('parsing', () => {
  it.each(['pdf', 'docx'] as const)('reads a %s resume', async (kind) => {
    const data = kind === 'pdf' ? await makePdf() : await makeDocx();
    const r = parseByRules(await extractResumeText(data, validateResumeFile(data, MAX).mimeType));
    expect(r.contact).toMatchObject({ fullName: 'Asha Rao', email: 'asha.rao@example.com', linkedinUrl: 'https://linkedin.com/in/asharao', githubUrl: 'https://github.com/asharao' });
    expect(r.contact.phone).toContain('98765');
    expect(r.skills).toEqual(expect.arrayContaining(['JavaScript', 'TypeScript', 'Python', 'PostgreSQL', 'Redis']));
    expect(r.experience).toHaveLength(2);
    expect(r.experience[0]).toMatchObject({ title: 'Backend Engineer', company: 'Initrode', startDate: '2023-06', isCurrent: true });
    expect(r.experience[0].highlights).toHaveLength(2);
    expect(r.experience[1]).toMatchObject({ title: 'Intern', company: 'Globex', endDate: '2023-05' });
    expect(r.education[0].institution).toContain('RV College');
    expect(r.certifications[0].name).toBe('AWS Certified Cloud Practitioner');
  });
  it('reads dates without inventing a month', () => {
    expect(parseDate('Jun 2023')).toBe('2023-06');
    expect(parseDate('06/2023')).toBe('2023-06');
    expect(parseDate('2023')).toBe('2023');
    expect(parseDate("Sept '21")).toBe('2021-09');
    expect(parseDate('recently')).toBeNull();
  });
  it('explains a file with no text', async () => expect(extractResumeText(await makePdf(['']), 'application/pdf')).rejects.toThrow('scan'));
  it('drops everything from the AI that is not in the resume', () => {
    const text = RESUME_LINES.join('\n');
    const lines = text.split('\n').filter(Boolean);
    const bullet = lines.findIndex((l) => l.includes('billing API')) + 1;
    const { parsed, dropped } = mergeAiResult(text, parseByRules(text), {
      fullName: 'Asha Rao', location: 'Paris', summaryLines: [], skills: ['Redis', 'Kubernetes'],
      experience: [{ company: 'Initrode', title: 'Backend Engineer', start: '2023-06', end: 'present', lines: [bullet, 9999] }, { company: 'Google', title: 'Staff Engineer', start: null, end: null, lines: [] }],
      education: [], projects: [{ name: 'Moon Lander', tech: [], lines: [] }], certifications: [],
    });
    expect(parsed.experience).toHaveLength(1);
    expect(parsed.experience[0].highlights).toEqual(['Built a billing API in Node.js used by 40 teams']);
    expect(parsed.skills).not.toContain('Kubernetes');
    expect(parsed.contact.location).toBeNull();
    expect(parsed.projects).toEqual([]);
    expect(dropped).toEqual(expect.arrayContaining(['Paris', 'Kubernetes', 'Google', 'Moon Lander']));
  });
});

const profile = {
  fullName: 'Asha Rao', email: 'a@b.co', phone: null, location: 'Bengaluru', headline: 'Backend engineer', summary: 'Backend engineer. Salary target ₹20,00,000.', yearsExperience: null, linkedinUrl: null, githubUrl: null, portfolioUrl: null, achievements: [],
  skills: [{ id: 's1', name: 'Node.js' }, { id: 's2', name: 'PostgreSQL' }], education: [], certifications: [], projects: [],
  experience: [{ id: 'e1', title: 'Backend Engineer', company: 'Initrode', location: null, startDate: '2023-06', endDate: null, isCurrent: true, highlights: ['Built a billing API used by 40 teams', 'Tuned PostgreSQL'] }],
} as unknown as FullProfile;
const job = { title: 'Platform Engineer', company: 'Acme', description: 'PostgreSQL and Kubernetes' };

describe('fact check', () => {
  it('accepts text made of profile facts', () => expect(unsupportedClaims('I work at Initrode, where I built a billing API for 40 teams with Node.js. I would like to join Acme.', profile, ['Acme'])).toEqual([]));
  it.each([
    ['I have used Kubernetes in production.', 'Kubernetes'], ['I improved sales by 55%.', '55%'], ['I worked at Google before.', 'Google'], ['I am certified in this area.', 'certified'], ['I led a team there.', 'led a team'],
  ])('rejects "%s"', (text, claim) => expect(unsupportedClaims(text, profile)).toContain(claim));
});

describe('tailoring', () => {
  it('only reorders facts and reports what it refused', () => {
    const { content, rejected } = buildContent(profile, job, {
      summary: 'Engineer with Kubernetes and 12 years of work.', experienceIds: ['e1'], projectIds: ['nope'], skills: ['PostgreSQL', 'Kubernetes'], highlights: { e1: [1, 0, 7] },
    });
    expect(content.skills).toEqual(['PostgreSQL', 'Node.js']);
    expect(content.experience[0].highlights).toEqual(['Tuned PostgreSQL', 'Built a billing API used by 40 teams']);
    expect(content.summary).toBe(profile.summary);
    expect(rejected).toEqual(expect.arrayContaining(['Kubernetes', '12']));
  });
  it('works without AI and puts relevant facts first', () => {
    const { content } = buildContent(profile, job, null);
    expect(content.skills[0]).toBe('PostgreSQL');
    expect(content.experience[0].highlights[0]).toBe('Tuned PostgreSQL');
  });
  it('renders a PDF with readable text, including the rupee sign', async () => {
    const text = await extractResumeText(await renderResume(buildContent(profile, job, null).content), 'application/pdf');
    for (const part of ['Asha Rao', 'Initrode', '₹20,00,000', 'Built a billing API']) expect(text).toContain(part);
    expect(text).not.toContain('Kubernetes');
  });
});
