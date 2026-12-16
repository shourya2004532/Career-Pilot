import { describe, expect, it } from 'vitest';
import type { SafeHttpService, SafeResponse } from '../../src/common/safe-http.service.js';
import { AdzunaAdapter, AshbyAdapter, GreenhouseAdapter, LeverAdapter } from '../../src/job-sources/adapters/board-adapters.js';
import { RestrictedAdapter } from '../../src/job-sources/adapters/web-adapters.js';

const criteria = { roles: ['Backend Engineer'], keywords: [], locations: ['Pune'] };
/** Answers with a fixed body, in the shape each provider documents, and remembers the addresses. */
const http = (body: unknown, status = 200) => {
  const urls: string[] = [];
  const get = (url: string): Promise<SafeResponse> => { urls.push(url); return Promise.resolve({ status, url, headers: new Headers(), text: JSON.stringify(body) }); };
  return { service: { get } as unknown as SafeHttpService, urls };
};

describe('job board adapters', () => {
  it('reads Greenhouse', async () => {
    const h = http({ jobs: [
      { id: 7, title: 'Backend Engineer ', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/7', location: { name: 'Remote - India' }, content: '&lt;p&gt;Pay: ₹20,00,000 - ₹30,00,000 a year&lt;/p&gt;', first_published: '2026-12-01T10:00:00-05:00' },
      { title: 'broken entry' },
    ] });
    const jobs = await new GreenhouseAdapter(h.service, 'acme', 'Acme').discoverJobs(criteria);
    expect(h.urls).toEqual(['https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true']);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ externalId: 'acme:7', title: 'Backend Engineer', company: 'Acme', workMode: 'REMOTE', description: 'Pay: ₹20,00,000 - ₹30,00,000 a year', salaryMin: 2000000, salaryCurrency: 'INR' });
  });
  it('reads Lever', async () => {
    const h = http([{
      id: 'x', text: 'Engineer', hostedUrl: 'https://jobs.lever.co/acme/x', createdAt: 1765000000000, workplaceType: 'hybrid', descriptionPlain: 'About', lists: [{ text: 'You have', content: '<li>Node.js</li>' }],
      categories: { location: 'Pune', commitment: 'Full-time', allLocations: ['Pune', 'Mumbai'] }, salaryRange: { min: 10, max: 20, currency: 'USD', interval: 'per-hour-wage' },
    }]);
    const [job] = await new LeverAdapter(h.service, 'acme', 'Acme').discoverJobs(criteria);
    expect(job).toMatchObject({ location: 'Pune; Mumbai', workMode: 'HYBRID', employmentType: 'FULL_TIME', salaryMin: null, applyUrl: 'https://jobs.lever.co/acme/x/apply' });
    expect(job.description).toContain('• Node.js');
  });
  it('reads Ashby and skips unlisted jobs', async () => {
    const base = { title: 'Engineer', jobUrl: 'https://jobs.ashbyhq.com/acme/1', isRemote: true, employmentType: 'FullTime', descriptionPlain: 'Work' };
    const h = http({ jobs: [
      { ...base, id: '1', isListed: true, compensation: { summaryComponents: [{ compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'USD', minValue: 100000, maxValue: 120000 }] } }, { ...base, id: '2', isListed: false },
    ] });
    const jobs = await new AshbyAdapter(h.service, 'acme', 'Acme').discoverJobs(criteria);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ workMode: 'REMOTE', employmentType: 'FULL_TIME', salaryMax: 120000, salaryCurrency: 'USD' });
  });
  it('reads Adzuna, ignores guessed salaries and keeps the key out of errors', async () => {
    const item = { title: '<strong>Backend</strong> Engineer', redirect_url: 'https://www.adzuna.in/land/ad/1', company: { display_name: 'Acme' }, location: { display_name: 'Pune' }, salary_min: 900000, salary_max: 1200000 };
    const h = http({ results: [{ ...item, id: 1, salary_is_predicted: '1' }, { ...item, id: 2, salary_is_predicted: '0' }] });
    const options = { appId: 'app', appKey: 'topsecret', country: 'in' };
    const jobs = await new AdzunaAdapter(h.service, options).discoverJobs(criteria);
    expect(new URL(h.urls[0]).searchParams.get('where')).toBe('Pune');
    expect(jobs.map((j) => j.salaryMin)).toEqual([null, 900000]);
    expect(jobs[0].title).toBe('Backend Engineer');
    await expect(new AdzunaAdapter(http({}, 401).service, options).discoverJobs(criteria)).rejects.toSatisfy((e: Error) => !e.message.includes('topsecret') && e.message.includes('refused'));
  });
  it('explains wrong names and unknown formats', async () => {
    await expect(new GreenhouseAdapter(http({}, 404).service, 'nope', 'X').discoverJobs(criteria)).rejects.toThrow('does not exist');
    await expect(new LeverAdapter(http({ error: 1 }).service, 'x', 'X').discoverJobs(criteria)).rejects.toThrow('unknown format');
  });
  it('makes no request for a restricted platform', async () => {
    await expect(new RestrictedAdapter('LinkedIn', 'Not allowed.').discoverJobs()).rejects.toThrow('LinkedIn cannot be searched');
  });
});
