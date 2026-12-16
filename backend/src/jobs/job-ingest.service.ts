import { Injectable } from '@nestjs/common';
import { sha256 } from '../common/crypto.service.js';
import { normalize, normalizeUrl } from '../common/text.js';
import type { JobSource, Prisma } from '../generated/prisma/client.js';
import type { JobSourceType } from '../generated/prisma/enums.js';
import { parseExperience } from '../job-sources/job-facts.js';
import type { DiscoveredJob } from '../job-sources/job-source.types.js';
import type { JobFacts } from '../matching/scoring.js';
import { isUniqueViolation, PrismaService } from '../prisma/prisma.service.js';

export interface IngestResult { createdIds: string[]; changedIds: string[]; duplicates: number }

export function jobFingerprint(j: Pick<DiscoveredJob, 'company' | 'title' | 'location'>): string {
  const company = normalize(j.company).replace(/\b(pvt|private|ltd|limited|inc|llc|llp|gmbh|corp|corporation|technologies|technology)\b/g, '').replace(/\s+/g, ' ').trim();
  return sha256([company, normalize(j.title), normalize(j.location ?? '')].join('|'));
}

export function toFacts(j: DiscoveredJob): JobFacts {
  const years = parseExperience(`${j.title}\n${j.description}`);
  return { ...j, experienceMin: years.min, experienceMax: years.max };
}

@Injectable()
export class JobIngestService {
  constructor(private readonly prisma: PrismaService) {}

  /** Stores jobs once each. The same job is recognised by source id, by address, or by company, title and place. */
  async ingest(userId: string, source: Pick<JobSource, 'type'> & { id: string | null }, jobs: DiscoveredJob[]): Promise<IngestResult> {
    const result: IngestResult = { createdIds: [], changedIds: [], duplicates: 0 };
    for (const job of jobs) await this.one(userId, source, job, result);
    return result;
  }

  private async one(userId: string, source: { id: string | null; type: JobSourceType }, j: DiscoveredJob, result: IngestResult): Promise<void> {
    const facts = toFacts(j);
    const normalizedUrl = normalizeUrl(j.url);
    const fingerprint = jobFingerprint(j);
    const content = {
      title: j.title.slice(0, 300), company: j.company.slice(0, 200), location: j.location?.slice(0, 500) ?? null, workMode: j.workMode, employmentType: j.employmentType,
      description: j.description.slice(0, 50_000), url: j.url, applyUrl: j.applyUrl, salaryMin: j.salaryMin, salaryMax: j.salaryMax, salaryCurrency: j.salaryCurrency,
      experienceMin: facts.experienceMin, experienceMax: facts.experienceMax, postedAt: j.postedAt,
    } satisfies Prisma.JobUncheckedUpdateInput;

    const existing = await this.find(userId, source.type, j.externalId, normalizedUrl, fingerprint);
    if (existing) {
      const sameListing = existing.sourceType === source.type && existing.externalId === j.externalId;
      if (!sameListing) {
        result.duplicates += 1;
        await this.prisma.job.update({ where: { id: existing.id }, data: { lastSeenAt: new Date() } });
        return;
      }
      const changed = existing.description !== content.description || existing.title !== content.title || existing.location !== content.location;
      await this.prisma.job.update({
        where: { id: existing.id },
        // Dismissed stays dismissed. A listing that came back is open again.
        data: { ...content, lastSeenAt: new Date(), ...(existing.status === 'EXPIRED' ? { status: 'ACTIVE' } : {}) },
      });
      if (changed) result.changedIds.push(existing.id);
      return;
    }
    try {
      const created = await this.prisma.job.create({
        data: { ...content, userId, sourceId: source.id, sourceType: source.type, externalId: j.externalId, normalizedUrl, fingerprint }, select: { id: true },
      });
      result.createdIds.push(created.id);
    } catch (e) {
      // Another run stored it a moment ago.
      if (!isUniqueViolation(e)) throw e;
      result.duplicates += 1;
    }
  }

  private async find(userId: string, sourceType: JobSourceType, externalId: string, normalizedUrl: string | null, fingerprint: string) {
    return (
      (await this.prisma.job.findFirst({ where: { userId, sourceType, externalId } })) ??
      this.prisma.job.findFirst({ where: { userId, OR: [{ fingerprint }, ...(normalizedUrl ? [{ normalizedUrl }] : [])] } })
    );
  }

  /** For sources that list every open job: what is no longer listed has closed. */
  async expireMissing(userId: string, sourceId: string, seenSince: Date): Promise<number> {
    const { count } = await this.prisma.job.updateMany({ where: { userId, sourceId, status: 'ACTIVE', lastSeenAt: { lt: seenSince } }, data: { status: 'EXPIRED' } });
    return count;
  }
}
