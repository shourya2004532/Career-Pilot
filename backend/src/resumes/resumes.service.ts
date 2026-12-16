import { Inject, Injectable } from '@nestjs/common';
import type { Readable } from 'node:stream';
import { sha256 } from '../common/crypto.service.js';
import { ENV, type Env } from '../common/env.js';
import { DomainError, notFound } from '../common/errors.js';
import { normalize } from '../common/text.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueueService } from '../queue/queue.service.js';
import { StorageService } from '../storage/storage.service.js';
import { validateResumeFile } from './file-validation.js';
import { parsedResumeSchema } from './resume.schemas.js';

const versionFields = {
  id: true, version: true, fileName: true, mimeType: true, sizeBytes: true, parseStatus: true, parseError: true, parsedBy: true, provenance: true, createdAt: true,
} as const;

const cleanName = (name: string) =>
  // Multer reads file names as Latin-1.
  Buffer.from(name, 'latin1').toString('utf8').replace(/[\p{Cc}\\/:*?"<>|]/gu, '').trim().slice(-120) || 'resume';

@Injectable()
export class ResumesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: QueueService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  list(userId: string) {
    return this.prisma.resume.findMany({
      where: { userId }, orderBy: [{ kind: 'asc' }, { isDefault: 'desc' }, { updatedAt: 'desc' }],
      include: { versions: { select: versionFields, orderBy: { version: 'desc' } }, targetJob: { select: { id: true, title: true, company: true } } },
    });
  }

  /** A new resume, or a new version when `resumeId` is given. Earlier versions stay. */
  async upload(userId: string, file: { originalname: string; buffer: Buffer }, opts: { resumeId?: string; name?: string }) {
    const type = validateResumeFile(file.buffer, this.env.MAX_UPLOAD_MB * 1_000_000);
    const fileName = cleanName(file.originalname);
    const hash = sha256(file.buffer);
    const target = opts.resumeId
      ? await this.prisma.resume.findFirst({ where: { id: opts.resumeId, userId, kind: 'ORIGINAL' }, include: { versions: true } })
      : null;
    if (opts.resumeId && !target) throw notFound('That resume');
    if (target?.versions.some((v) => v.sha256 === hash)) throw new DomainError('DUPLICATE_FILE', 'This file is already a version of that resume.', 409);

    const storageKey = await this.storage.put('resumes', userId, type.extension, file.buffer);
    try {
      const version = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
        const resume = target ?? (await tx.resume.create({
          data: {
            userId, kind: 'ORIGINAL', name: opts.name?.trim() || fileName.replace(/\.(pdf|docx)$/i, ''),
            isDefault: (await tx.resume.count({ where: { userId, isDefault: true } })) === 0,
          },
        }));
        const last = await tx.resumeVersion.aggregate({ where: { resumeId: resume.id }, _max: { version: true } });
        return tx.resumeVersion.create({
          data: {
            resumeId: resume.id, version: (last._max.version ?? 0) + 1, fileName, storageKey, sha256: hash, sizeBytes: file.buffer.length, mimeType: type.mimeType,
          },
          select: { ...versionFields, resumeId: true },
        });
      });
      const task = await this.analyze(userId, version.id);
      return { ...version, taskId: task.id };
    } catch (e) {
      await this.storage.delete(storageKey);
      throw e;
    }
  }

  private analyze(userId: string, versionId: string) {
    return this.queue.enqueueUnlessOpen(versionId, { userId, type: 'RESUME_ANALYSIS', payload: { versionId }, priority: 10 });
  }

  async reanalyze(userId: string, versionId: string) {
    const v = await this.version(userId, versionId);
    await this.prisma.resumeVersion.update({ where: { id: v.id }, data: { parseStatus: 'PENDING', parseError: null } });
    return { taskId: (await this.analyze(userId, v.id)).id };
  }

  async version(userId: string, versionId: string) {
    const version = await this.prisma.resumeVersion.findFirst({ where: { id: versionId, resume: { userId } }, include: { resume: true } });
    if (!version) throw notFound('That resume version');
    return version;
  }

  async details(userId: string, versionId: string) {
    const { storageKey: _key, sha256: _hash, resume, ...rest } = await this.version(userId, versionId);
    return { ...rest, resume: { id: resume.id, name: resume.name, kind: resume.kind } };
  }

  async open(userId: string, versionId: string): Promise<{ stream: Readable; fileName: string; mimeType: string; sizeBytes: number }> {
    const v = await this.version(userId, versionId);
    return { stream: await this.storage.stream(v.storageKey), fileName: v.fileName, mimeType: v.mimeType, sizeBytes: v.sizeBytes };
  }

  async update(userId: string, id: string, dto: { name?: string; isDefault?: true }) {
    await this.prisma.$transaction(async (tx) => {
      const resume = await tx.resume.findFirst({ where: { id, userId } });
      if (!resume) throw notFound('That resume');
      if (dto.isDefault) await tx.resume.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      await tx.resume.update({ where: { id }, data: dto });
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    const resume = await this.prisma.resume.findFirst({ where: { id, userId }, include: { versions: { include: { _count: { select: { applications: true } } } } } });
    if (!resume) throw notFound('That resume');
    if (resume.versions.some((v) => v._count.applications > 0)) {
      throw new DomainError('RESUME_IN_USE', 'An application uses this resume, so it is kept as part of that record.', 409);
    }
    await this.prisma.resume.delete({ where: { id } });
    await Promise.all(resume.versions.map((v) => this.storage.delete(v.storageKey)));
  }

  /** Copies parsed facts the user has reviewed into the profile. Fills gaps and adds entries; it never overwrites. */
  async importToProfile(userId: string, versionId: string) {
    const version = await this.version(userId, versionId);
    const parsed = parsedResumeSchema.safeParse(version.parsedData);
    if (!parsed.success) throw new DomainError('NOT_PARSED', 'This version has no parsed information yet.', 409);
    const data = parsed.data;
    const key = (...parts: (string | null)[]) => normalize(parts.filter(Boolean).join(' '));
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.profile.findUniqueOrThrow({
        where: { userId }, include: { skills: true, experience: true, education: true, projects: true, certifications: true },
      });
      const c = data.contact;
      await tx.profile.update({
        where: { id: p.id },
        data: {
          fullName: p.fullName ?? c.fullName, email: p.email ?? c.email, phone: p.phone ?? c.phone, location: p.location ?? c.location,
          linkedinUrl: p.linkedinUrl ?? c.linkedinUrl, githubUrl: p.githubUrl ?? c.githubUrl, portfolioUrl: p.portfolioUrl ?? c.portfolioUrl,
          summary: p.summary ?? data.summary,
        },
      });
      const fresh = <T>(items: T[], have: string[], keyOf: (t: T) => string) => {
        const seen = new Set(have);
        return items.filter((i) => !seen.has(keyOf(i)) && seen.add(keyOf(i)));
      };
      const skills = fresh(data.skills, p.skills.map((s) => s.normalizedName), normalize);
      const experience = fresh(data.experience, p.experience.map((e) => key(e.title, e.company)), (e) => key(e.title, e.company));
      const education = fresh(data.education, p.education.map((e) => key(e.institution, e.degree)), (e) => key(e.institution, e.degree));
      const projects = fresh(data.projects, p.projects.map((e) => key(e.name)), (e) => key(e.name));
      const certifications = fresh(data.certifications, p.certifications.map((e) => key(e.name)), (e) => key(e.name));
      const place = <T>(items: T[], offset: number) => items.map((item, i) => ({ ...item, profileId: p.id, position: offset + i }));
      await tx.skill.createMany({ data: skills.map((name) => ({ profileId: p.id, name, normalizedName: normalize(name) })), skipDuplicates: true });
      await tx.experience.createMany({ data: place(experience, p.experience.length) });
      await tx.education.createMany({ data: place(education, p.education.length) });
      await tx.project.createMany({ data: place(projects, p.projects.length) });
      await tx.certification.createMany({ data: place(certifications, p.certifications.length) });
      return {
        added: { skills: skills.length, experience: experience.length, education: education.length, projects: projects.length, certifications: certifications.length },
      };
    });
  }

  async tailor(userId: string, jobId: string) {
    const job = await this.prisma.job.findFirst({ where: { id: jobId, userId }, select: { id: true } });
    if (!job) throw notFound('That job');
    return { taskId: (await this.queue.enqueueUnlessOpen(jobId, { userId, type: 'RESUME_TAILORING', payload: { jobId }, priority: 10 })).id };
  }
}
