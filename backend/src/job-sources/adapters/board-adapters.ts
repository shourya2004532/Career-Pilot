import { z } from 'zod';
import type { SafeHttpService } from '../../common/safe-http.service.js';
import { DomainError } from '../../common/errors.js';
import { decodeEntities, htmlToText } from '../../common/text.js';
import { parseDateOrNull, parseEmploymentType, parseSalary, parseWorkMode } from '../job-facts.js';
import type { DiscoveredJob, JobDetails, JobSearchCriteria, JobSourceAdapter } from '../job-source.types.js';

/** Reads JSON and checks its shape. Addresses can hold API keys, so they never appear in errors. */
export async function getJson<T extends z.ZodType>(http: SafeHttpService, url: string, schema: T, what: string, signal?: AbortSignal): Promise<z.infer<T>> {
  const res = await http.get(url, { accept: 'application/json', maxBytes: 30_000_000, timeoutMs: 45_000, signal });
  if (res.status === 404) throw new DomainError('SOURCE_NOT_FOUND', `${what} does not exist. Check the name.`, 502);
  if (res.status === 401 || res.status === 403) throw new DomainError('SOURCE_DENIED', `${what} refused access (HTTP ${res.status}).`, 502);
  if (res.status === 429) throw new DomainError('SOURCE_RATE_LIMITED', `${what} is limiting requests. The next run will try again.`, 502);
  if (res.status !== 200) throw new DomainError('SOURCE_FAILED', `${what} answered with HTTP ${res.status}.`, 502);
  let body: unknown;
  try {
    body = JSON.parse(res.text);
  } catch {
    throw new DomainError('SOURCE_FAILED', `${what} did not return JSON.`, 502);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new DomainError('SOURCE_FAILED', `${what} returned an unknown format.`, 502);
  return parsed.data;
}

/** Keeps good entries when a few in a list are malformed. */
const lenient = <T extends z.ZodType>(item: T) =>
  z.array(z.unknown()).transform((list) => list.flatMap((raw) => {
    const r = item.safeParse(raw);
    return r.success ? [r.data] : [];
  }));

// ------------------------------------------------------------ Greenhouse

const greenhouseJob = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  title: z.string(),
  absolute_url: z.string(),
  company_name: z.string().nullish(),
  location: z.object({ name: z.string().nullish() }).nullish(),
  content: z.string().nullish(),
  first_published: z.string().nullish(),
  updated_at: z.string().nullish(),
});

/** Public Job Board API: https://developers.greenhouse.io/job-board.html */
export class GreenhouseAdapter implements JobSourceAdapter {
  constructor(private readonly http: SafeHttpService, private readonly board: string, private readonly company: string) {}

  private get base() {
    return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(this.board)}/jobs`;
  }

  async discoverJobs(c: JobSearchCriteria): Promise<DiscoveredJob[]> {
    const body = await getJson(this.http, `${this.base}?content=true`, z.object({ jobs: lenient(greenhouseJob) }), `Greenhouse board "${this.board}"`, c.signal);
    return body.jobs.map((j) => this.map(j));
  }

  async getJobDetails(id: string): Promise<JobDetails | null> {
    return this.map(await getJson(this.http, `${this.base}/${encodeURIComponent(id)}`, greenhouseJob, 'That Greenhouse job'));
  }

  private map(j: z.infer<typeof greenhouseJob>): DiscoveredJob {
    const description = htmlToText(decodeEntities(j.content ?? ''));
    const salary = parseSalary(description);
    const location = j.location?.name ?? null;
    return {
      externalId: `${this.board}:${j.id}`, title: j.title.trim(), company: j.company_name?.trim() || this.company, location, description, url: j.absolute_url, applyUrl: j.absolute_url,
      workMode: parseWorkMode(location, j.title), employmentType: parseEmploymentType(j.title),
      salaryMin: salary.min, salaryMax: salary.max, salaryCurrency: salary.currency, postedAt: parseDateOrNull(j.first_published ?? j.updated_at),
    };
  }
}

// ------------------------------------------------------------ Lever

const leverJob = z.object({
  id: z.string(),
  text: z.string(),
  hostedUrl: z.string(),
  applyUrl: z.string().nullish(),
  createdAt: z.number().nullish(),
  workplaceType: z.string().nullish(),
  descriptionPlain: z.string().nullish(),
  additionalPlain: z.string().nullish(),
  lists: z.array(z.object({ text: z.string().nullish(), content: z.string().nullish() })).nullish(),
  categories: z.object({ location: z.string().nullish(), commitment: z.string().nullish(), allLocations: z.array(z.string()).nullish() }).nullish(),
  salaryRange: z.object({ min: z.number().nullish(), max: z.number().nullish(), currency: z.string().nullish(), interval: z.string().nullish() }).nullish(),
});

/** Public Postings API: https://github.com/lever/postings-api */
export class LeverAdapter implements JobSourceAdapter {
  constructor(private readonly http: SafeHttpService, private readonly site: string, private readonly company: string) {}

  private get base() {
    return `https://api.lever.co/v0/postings/${encodeURIComponent(this.site)}`;
  }

  async discoverJobs(c: JobSearchCriteria): Promise<DiscoveredJob[]> {
    const jobs = await getJson(this.http, `${this.base}?mode=json`, lenient(leverJob), `Lever site "${this.site}"`, c.signal);
    return jobs.map((j) => this.map(j));
  }

  async getJobDetails(id: string): Promise<JobDetails | null> {
    return this.map(await getJson(this.http, `${this.base}/${encodeURIComponent(id)}?mode=json`, leverJob, 'That Lever job'));
  }

  private map(j: z.infer<typeof leverJob>): DiscoveredJob {
    const description = [
      j.descriptionPlain, ...(j.lists ?? []).map((l) => `${l.text ?? ''}\n${htmlToText(l.content ?? '')}`), j.additionalPlain,
    ].filter(Boolean).join('\n\n').trim();
    const yearly = /year/i.test(j.salaryRange?.interval ?? '');
    const salary = yearly
      ? { min: j.salaryRange?.min ?? null, max: j.salaryRange?.max ?? null, currency: j.salaryRange?.currency ?? null }
      : parseSalary(description);
    const location = j.categories?.allLocations?.join('; ') || j.categories?.location || null;
    return {
      externalId: `${this.site}:${j.id}`, title: j.text.trim(), company: this.company, location, description, url: j.hostedUrl, applyUrl: j.applyUrl ?? `${j.hostedUrl}/apply`,
      workMode: parseWorkMode(j.workplaceType, location), employmentType: parseEmploymentType(j.categories?.commitment, j.text),
      salaryMin: round(salary.min), salaryMax: round(salary.max), salaryCurrency: salary.currency, postedAt: parseDateOrNull(j.createdAt),
    };
  }
}

const round = (n: number | null) => (n === null ? null : Math.round(n));

// ------------------------------------------------------------ Ashby

const ashbyJob = z.object({
  id: z.string(),
  title: z.string(),
  location: z.string().nullish(),
  secondaryLocations: z.array(z.object({ location: z.string().nullish() })).nullish(),
  isRemote: z.boolean().nullish(),
  isListed: z.boolean().nullish(),
  workplaceType: z.string().nullish(),
  employmentType: z.string().nullish(),
  descriptionPlain: z.string().nullish(),
  descriptionHtml: z.string().nullish(),
  publishedAt: z.string().nullish(),
  jobUrl: z.string(),
  applyUrl: z.string().nullish(),
  compensation: z.object({
    summaryComponents: z.array(z.object({
      compensationType: z.string().nullish(), interval: z.string().nullish(), currencyCode: z.string().nullish(), minValue: z.number().nullish(), maxValue: z.number().nullish(),
    })).nullish(),
  }).nullish(),
});

/** Public Job Postings API: https://developers.ashbyhq.com/docs/public-job-posting-api */
export class AshbyAdapter implements JobSourceAdapter {
  constructor(private readonly http: SafeHttpService, private readonly board: string, private readonly company: string) {}

  async discoverJobs(c: JobSearchCriteria): Promise<DiscoveredJob[]> {
    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(this.board)}?includeCompensation=true`;
    const body = await getJson(this.http, url, z.object({ jobs: lenient(ashbyJob) }), `Ashby board "${this.board}"`, c.signal);
    return body.jobs.filter((j) => j.isListed !== false).map((j) => {
      const pay = j.compensation?.summaryComponents?.find((x) => /salary/i.test(x.compensationType ?? '') && /year/i.test(x.interval ?? ''));
      const location = [j.location, ...(j.secondaryLocations ?? []).map((l) => l.location)].filter(Boolean).join('; ') || null;
      return {
        externalId: `${this.board}:${j.id}`, title: j.title.trim(), company: this.company, location,
        description: j.descriptionPlain?.trim() || htmlToText(j.descriptionHtml ?? ''), url: j.jobUrl, applyUrl: j.applyUrl ?? j.jobUrl,
        workMode: j.isRemote && !/hybrid/i.test(j.workplaceType ?? '') ? 'REMOTE' : parseWorkMode(j.workplaceType, location),
        employmentType: parseEmploymentType(j.employmentType?.replace(/([a-z])([A-Z])/g, '$1 $2'), j.title),
        salaryMin: round(pay?.minValue ?? null), salaryMax: round(pay?.maxValue ?? null), salaryCurrency: pay?.currencyCode ?? null,
        postedAt: parseDateOrNull(j.publishedAt),
      };
    });
  }
}

// ------------------------------------------------------------ Adzuna

const adzunaJob = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  title: z.string(),
  description: z.string().nullish(),
  redirect_url: z.string(),
  created: z.string().nullish(),
  company: z.object({ display_name: z.string().nullish() }).nullish(),
  location: z.object({ display_name: z.string().nullish() }).nullish(),
  salary_min: z.number().nullish(),
  salary_max: z.number().nullish(),
  salary_is_predicted: z.union([z.string(), z.number()]).nullish(),
  contract_time: z.string().nullish(),
  contract_type: z.string().nullish(),
});

const ADZUNA_CURRENCY: Record<string, string> = { in: 'INR', gb: 'GBP', us: 'USD', ca: 'CAD', au: 'AUD', sg: 'SGD', de: 'EUR', fr: 'EUR', nl: 'EUR', at: 'EUR', it: 'EUR', es: 'EUR', be: 'EUR' };

/** Official search API, free key required: https://developer.adzuna.com */
export class AdzunaAdapter implements JobSourceAdapter {
  constructor(private readonly http: SafeHttpService, private readonly options: { appId: string; appKey: string; country: string }) {}

  async discoverJobs(c: JobSearchCriteria): Promise<DiscoveredJob[]> {
    const { appId, appKey, country } = this.options;
    const roles = c.roles.slice(0, 4);
    const places = c.locations.filter((l) => !/remote|anywhere/i.test(l)).slice(0, 3);
    const found = new Map<string, DiscoveredJob>();
    for (const what of roles.length ? roles : c.keywords.slice(0, 2)) {
      for (const where of places.length ? places : ['']) {
        const q = new URLSearchParams({
          app_id: appId, app_key: appKey, what, results_per_page: '50', max_days_old: '30', sort_by: 'date', 'content-type': 'application/json', ...(where ? { where } : {}),
        });
        const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/1?${q.toString()}`;
        const body = await getJson(this.http, url, z.object({ results: lenient(adzunaJob) }), 'Adzuna', c.signal);
        for (const j of body.results) {
          const stated = String(j.salary_is_predicted ?? '0') !== '1';
          const description = htmlToText(j.description ?? '');
          const title = htmlToText(j.title);
          found.set(j.id, {
            externalId: j.id, title, company: j.company?.display_name?.trim() || 'Company not stated', location: j.location?.display_name ?? null,
            // Adzuna gives only the start of each description.
            description, url: j.redirect_url, applyUrl: j.redirect_url, workMode: parseWorkMode(title, description),
            employmentType: parseEmploymentType(j.contract_type, j.contract_time),
            salaryMin: stated ? round(j.salary_min ?? null) : null, salaryMax: stated ? round(j.salary_max ?? null) : null,
            salaryCurrency: stated && j.salary_min ? (ADZUNA_CURRENCY[country] ?? null) : null, postedAt: parseDateOrNull(j.created),
          });
        }
      }
    }
    return [...found.values()];
  }
}
