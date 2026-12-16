import { XMLParser } from 'fast-xml-parser';
import { restrictedPlatform } from '../../automation/host-policy.js';
import { sha256 } from '../../common/crypto.service.js';
import { DomainError } from '../../common/errors.js';
import type { SafeHttpService } from '../../common/safe-http.service.js';
import { decodeEntities, htmlToText, normalizeUrl } from '../../common/text.js';
import { parseDateOrNull, parseEmploymentType, parseSalary, parseWorkMode } from '../job-facts.js';
import type { DiscoveredJob, JobSearchCriteria, JobSourceAdapter } from '../job-source.types.js';
import { robotsAllows } from '../robots.js';

/** Throws when a site may not be read automatically: a restricted platform, or a robots.txt rule. */
export async function assertCrawlable(http: SafeHttpService, raw: string, signal?: AbortSignal): Promise<void> {
  const url = http.assertAllowedUrl(raw);
  const platform = restrictedPlatform(url.hostname);
  if (platform) throw new DomainError('SOURCE_RESTRICTED', `${platform.name} cannot be read automatically. ${platform.reason}`, 403);
  const res = await http.get(`${url.origin}/robots.txt`, { maxBytes: 500_000, signal });
  // A missing file allows everything. A server error means "unknown", which is treated as no.
  if (res.status >= 500) throw new DomainError('SOURCE_DENIED', 'The site’s robots.txt could not be read, so the site was skipped.', 502);
  if (res.status === 200 && !robotsAllows(res.text, url.pathname + url.search)) {
    throw new DomainError('SOURCE_DENIED', 'The site’s robots.txt does not allow this page to be read automatically.', 403);
  }
}

type Json = Record<string, unknown>;
const asText = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : v && typeof v === 'object' && '#text' in v ? String(v['#text']) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const child = (v: unknown, key: string): unknown => (v && typeof v === 'object' ? (v as Json)[key] : undefined);

/** RSS 2.0 and Atom feeds that a job board publishes for readers. */
export class RssAdapter implements JobSourceAdapter {
  constructor(private readonly http: SafeHttpService, private readonly feedUrl: string, private readonly name: string) {}

  async discoverJobs(c: JobSearchCriteria): Promise<DiscoveredJob[]> {
    await assertCrawlable(this.http, this.feedUrl, c.signal);
    const res = await this.http.get(this.feedUrl, { accept: 'application/rss+xml, application/atom+xml, application/xml', signal: c.signal });
    if (res.status !== 200) throw new DomainError('SOURCE_FAILED', `The feed answered with HTTP ${res.status}.`, 502);
    let doc: unknown;
    try {
      // Entities are decoded by htmlToText, so the parser never expands any.
      doc = new XMLParser({ ignoreAttributes: false, processEntities: false, parseTagValue: false }).parse(res.text);
    } catch {
      throw new DomainError('SOURCE_FAILED', 'The feed is not valid XML.', 502);
    }
    const items = [...list(child(child(child(doc, 'rss'), 'channel'), 'item')), ...list(child(child(doc, 'feed'), 'entry'))];
    if (!items.length && !child(doc, 'rss') && !child(doc, 'feed')) throw new DomainError('SOURCE_FAILED', 'That address is not an RSS or Atom feed.', 502);
    return items.slice(0, 300).flatMap((item) => {
      const rawTitle = htmlToText(decodeEntities(asText(child(item, 'title'))));
      const link = asText(child(item, 'link')) || asText(child(list(child(item, 'link'))[0], '@_href'));
      const url = decodeEntities(link).trim();
      if (!rawTitle || !normalizeUrl(url)) return [];
      const description = htmlToText(decodeEntities(asText(child(item, 'description')) || asText(child(item, 'content')) || asText(child(item, 'summary'))));
      // "Company: Role" and "Role at Company" are the two common title forms.
      const colon = /^([^:]{2,60}):\s+(.{3,})$/.exec(rawTitle);
      const at = /^(.{3,}?)\s+(?:at|@)\s+([^@]{2,60})$/.exec(rawTitle);
      const stated = asText(child(item, 'company')) || asText(child(item, 'dc:creator'));
      const title = colon?.[2] ?? at?.[1] ?? rawTitle;
      const location = htmlToText(asText(child(item, 'region')) || asText(child(item, 'location'))) || null;
      const salary = parseSalary(description);
      return [{
        externalId: sha256(asText(child(item, 'guid')) || asText(child(item, 'id')) || url).slice(0, 40), title,
        company: htmlToText(stated) || colon?.[1] || at?.[2] || this.name, location, description, url, applyUrl: url,
        workMode: parseWorkMode(location, title), employmentType: parseEmploymentType(asText(child(item, 'type')), title),
        salaryMin: salary.min, salaryMax: salary.max, salaryCurrency: salary.currency,
        postedAt: parseDateOrNull(asText(child(item, 'pubDate')) || asText(child(item, 'published')) || asText(child(item, 'updated'))),
      }];
    });
  }
}

const MAX_LINKED_PAGES = 15;

/** Reads schema.org JobPosting data, which companies publish on career pages for search engines. */
export class CareerPageAdapter implements JobSourceAdapter {
  constructor(private readonly http: SafeHttpService, private readonly pageUrl: string, private readonly company: string) {}

  async discoverJobs(c: JobSearchCriteria): Promise<DiscoveredJob[]> {
    const first = await this.page(this.pageUrl, c.signal);
    const jobs = this.postings(first.text, first.url);
    if (!jobs.length) {
      for (const link of jobLinks(first.text, first.url).slice(0, MAX_LINKED_PAGES)) {
        try {
          const page = await this.page(link, c.signal);
          jobs.push(...this.postings(page.text, page.url));
        } catch (e) {
          if (c.signal?.aborted) throw e;
          // One unreadable page does not spoil the others.
        }
      }
    }
    if (!jobs.length) {
      throw new DomainError('SOURCE_FAILED', 'No structured job data was found on that page. If the company uses Greenhouse, Lever or Ashby, add that board instead.', 502);
    }
    return jobs;
  }

  private async page(url: string, signal?: AbortSignal) {
    await assertCrawlable(this.http, url, signal);
    const res = await this.http.get(url, { accept: 'text/html', maxBytes: 5_000_000, signal });
    if (res.status !== 200) throw new DomainError('SOURCE_FAILED', `The page answered with HTTP ${res.status}.`, 502);
    return res;
  }

  private postings(html: string, pageUrl: string): DiscoveredJob[] {
    const jobs: DiscoveredJob[] = [];
    for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      let data: unknown;
      try {
        data = JSON.parse(m[1]);
      } catch {
        continue;
      }
      for (const node of flatten(data)) {
        if (!list(node['@type']).includes('JobPosting') || typeof node.title !== 'string') continue;
        const raw = asText(node.url);
        const url = raw && URL.canParse(raw, pageUrl) ? new URL(raw, pageUrl).toString() : pageUrl;
        const description = htmlToText(decodeEntities(asText(node.description)));
        const places = list(node.jobLocation).map((l) => {
          const a = child(l, 'address');
          return typeof a === 'string' ? a : [child(a, 'addressLocality'), child(a, 'addressRegion'), asText(child(a, 'addressCountry')) || asText(child(child(a, 'addressCountry'), 'name'))].filter(Boolean).join(', ');
        }).filter(Boolean);
        const pay = child(node, 'baseSalary');
        const value = child(pay, 'value');
        const yearly = /year/i.test(asText(child(value, 'unitText')));
        const salary = yearly
          ? { min: Number(child(value, 'minValue') ?? child(value, 'value')) || null, max: Number(child(value, 'maxValue') ?? child(value, 'value')) || null, currency: asText(child(pay, 'currency')) || null }
          : parseSalary(description);
        const remote = /TELECOMMUTE/i.test(asText(node.jobLocationType));
        jobs.push({
          externalId: sha256(asText(child(node.identifier, 'value')) || `${normalizeUrl(url)}|${node.title}`).slice(0, 40),
          title: htmlToText(node.title), company: asText(child(node.hiringOrganization, 'name')) || this.company, location: places.join('; ') || null, description, url, applyUrl: url,
          workMode: remote ? 'REMOTE' : parseWorkMode(places.join(' '), node.title), employmentType: parseEmploymentType(...list(node.employmentType).map(asText), node.title),
          salaryMin: salary.min && Math.round(salary.min), salaryMax: salary.max && Math.round(salary.max), salaryCurrency: salary.currency, postedAt: parseDateOrNull(asText(node.datePosted)),
        });
      }
    }
    return jobs;
  }
}

function flatten(data: unknown): Json[] {
  if (Array.isArray(data)) return data.flatMap(flatten);
  if (!data || typeof data !== 'object') return [];
  const node = data as Json;
  return [node, ...flatten(node['@graph']), ...list(node.itemListElement).flatMap((i) => flatten(child(i, 'item') ?? i))];
}

function jobLinks(html: string, base: string): string[] {
  const host = new URL(base).host;
  const links = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*\bhref=["']([^"'#]+)["']/gi)) {
    const href = decodeEntities(m[1]);
    if (!URL.canParse(href, base)) continue;
    const u = new URL(href, base);
    if (u.host === host && /\/(jobs?|careers?|positions?|openings?|vacanc\w+)\/[^/]+/i.test(u.pathname)) links.add(u.toString());
  }
  links.delete(base);
  return [...links];
}

/** LinkedIn, Naukri, Indeed and Wellfound. Making a request here would break their rules, so none is made. */
export class RestrictedAdapter implements JobSourceAdapter {
  constructor(private readonly platform: string, private readonly reason: string) {}

  discoverJobs(): Promise<DiscoveredJob[]> {
    return Promise.reject(new DomainError('SOURCE_RESTRICTED', `${this.platform} cannot be searched automatically. ${this.reason} Add its jobs by pasting them.`, 403));
  }
}
