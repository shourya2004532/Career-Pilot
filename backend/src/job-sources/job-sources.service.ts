import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { RESTRICTED_PLATFORMS } from '../automation/host-policy.js';
import { ENV, type Env } from '../common/env.js';
import { DomainError, notFound } from '../common/errors.js';
import { SafeHttpService } from '../common/safe-http.service.js';
import { reqText } from '../common/schemas.js';
import type { JobSource } from '../generated/prisma/client.js';
import { JobSourceType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdzunaAdapter, AshbyAdapter, GreenhouseAdapter, LeverAdapter } from './adapters/board-adapters.js';
import { assertCrawlable, CareerPageAdapter, RestrictedAdapter, RssAdapter } from './adapters/web-adapters.js';
import type { JobSourceAdapter, SourceDescription } from './job-source.types.js';

export const createSourceSchema = z.object({ type: z.enum(JobSourceType), name: reqText(120), identifier: z.string().trim().max(500).default('') });
export const updateSourceSchema = z.object({ name: reqText(120).optional(), enabled: z.boolean().optional() });
export type CreateSourceDto = z.infer<typeof createSourceSchema>;

const BOARD_HOSTS: Partial<Record<JobSourceType, RegExp>> = {
  GREENHOUSE: /greenhouse\.io\/(?:v1\/boards\/|embed\/job_board\?for=)?([\w-]+)/i,
  LEVER: /lever\.co\/(?:v0\/postings\/)?([\w.-]+)/i,
  ASHBY: /ashbyhq\.com\/(?:posting-api\/job-board\/)?([\w.%-]+)/i,
};

@Injectable()
export class JobSourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly http: SafeHttpService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  describe(): SourceDescription[] {
    const restricted = (type: JobSourceType, label: string): SourceDescription => ({
      type, label, availability: 'restricted', identifierLabel: null, complete: false,
      help: `${RESTRICTED_PLATFORMS.find((p) => p.name === label)?.reason ?? ''} Paste jobs from it with "Add a job".`,
    });
    return [
      { type: 'GREENHOUSE', label: 'Greenhouse board', availability: 'available', identifierLabel: 'Board name or address', complete: true, help: 'From a careers address such as job-boards.greenhouse.io/acme, the name is acme.' },
      { type: 'LEVER', label: 'Lever site', availability: 'available', identifierLabel: 'Site name or address', complete: true, help: 'From jobs.lever.co/acme, the name is acme.' },
      { type: 'ASHBY', label: 'Ashby board', availability: 'available', identifierLabel: 'Board name or address', complete: true, help: 'From jobs.ashbyhq.com/acme, the name is acme.' },
      {
        type: 'ADZUNA', label: 'Adzuna search', identifierLabel: null, complete: false,
        availability: this.env.ADZUNA_APP_ID && this.env.ADZUNA_APP_KEY ? 'available' : 'needs-configuration',
        help: 'Searches many job boards for your roles and locations. Needs a free key from developer.adzuna.com in ADZUNA_APP_ID and ADZUNA_APP_KEY.',
      },
      { type: 'RSS', label: 'RSS or Atom feed', availability: 'available', identifierLabel: 'Feed address', complete: false, help: 'Any job feed that a site publishes for readers.' },
      { type: 'CAREER_PAGE', label: 'Company career page', availability: 'available', identifierLabel: 'Page address', complete: false, help: 'Works when the page publishes structured job data and its robots.txt allows reading.' },
      restricted('LINKEDIN', 'LinkedIn'), restricted('NAUKRI', 'Naukri'), restricted('INDEED', 'Indeed'), restricted('WELLFOUND', 'Wellfound'),
    ];
  }

  adapter(source: Pick<JobSource, 'type' | 'identifier' | 'name'>): JobSourceAdapter {
    switch (source.type) {
      case 'GREENHOUSE': return new GreenhouseAdapter(this.http, source.identifier, source.name);
      case 'LEVER': return new LeverAdapter(this.http, source.identifier, source.name);
      case 'ASHBY': return new AshbyAdapter(this.http, source.identifier, source.name);
      case 'RSS': return new RssAdapter(this.http, source.identifier, source.name);
      case 'CAREER_PAGE': return new CareerPageAdapter(this.http, source.identifier, source.name);
      case 'ADZUNA':
        if (!this.env.ADZUNA_APP_ID || !this.env.ADZUNA_APP_KEY) throw new DomainError('NOT_CONFIGURED', 'Set ADZUNA_APP_ID and ADZUNA_APP_KEY on the server first.');
        return new AdzunaAdapter(this.http, { appId: this.env.ADZUNA_APP_ID, appKey: this.env.ADZUNA_APP_KEY, country: this.env.ADZUNA_COUNTRY });
      default: {
        const d = this.describe().find((x) => x.type === source.type);
        return new RestrictedAdapter(d?.label ?? 'This source', d?.help ?? '');
      }
    }
  }

  list(userId: string) {
    return this.prisma.jobSource.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, include: { _count: { select: { jobs: true } } } });
  }

  async create(userId: string, dto: CreateSourceDto) {
    const info = this.describe().find((d) => d.type === dto.type);
    if (!info || info.availability === 'restricted') throw new DomainError('SOURCE_RESTRICTED', `${info?.label ?? 'That source'} cannot be added. ${info?.help ?? ''}`, 403);
    let identifier = dto.identifier;
    const board = BOARD_HOSTS[dto.type];
    if (board) {
      identifier = decodeURIComponent(board.exec(identifier)?.[1] ?? identifier);
      if (!/^[\w .-]{1,100}$/.test(identifier)) throw new DomainError('INVALID_IDENTIFIER', 'Enter the board name, for example acme.');
    } else if (dto.type === 'RSS' || dto.type === 'CAREER_PAGE') {
      await assertCrawlable(this.http, identifier).catch((e: unknown) => {
        throw e instanceof DomainError ? e : new DomainError('SOURCE_FAILED', 'That site could not be reached.', 502);
      });
    } else identifier = '';
    return this.prisma.jobSource.create({ data: { userId, type: dto.type, name: dto.name, identifier } });
  }

  async update(userId: string, id: string, data: z.infer<typeof updateSourceSchema>): Promise<void> {
    const { count } = await this.prisma.jobSource.updateMany({ where: { id, userId }, data });
    if (!count) throw notFound('That source');
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.jobSource.deleteMany({ where: { id, userId } });
    if (!count) throw notFound('That source');
  }

  /** Contacts the source now and says what came back. Saves nothing. */
  async test(userId: string, id: string): Promise<{ ok: boolean; count: number; sample: string[]; message: string | null }> {
    const source = await this.prisma.jobSource.findFirst({ where: { id, userId } });
    if (!source) throw notFound('That source');
    const pref = await this.prisma.jobPreference.findUniqueOrThrow({ where: { userId } });
    try {
      const jobs = await this.adapter(source).discoverJobs({ roles: pref.roles, keywords: pref.keywords, locations: pref.locations });
      return { ok: true, count: jobs.length, sample: jobs.slice(0, 5).map((j) => j.title), message: null };
    } catch (e) {
      return { ok: false, count: 0, sample: [], message: e instanceof DomainError ? e.message : 'The source could not be reached.' };
    }
  }
}
