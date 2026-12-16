import { Injectable } from '@nestjs/common';
import { notFound } from '../common/errors.js';
import { normalize } from '../common/text.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import type { ProfileDto, Section } from './profile.dto.js';

const include = {
  education: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
  experience: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
  skills: { orderBy: { name: 'asc' } },
  projects: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
  certifications: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
} satisfies Prisma.ProfileInclude;

export type FullProfile = Prisma.ProfileGetPayload<{ include: typeof include }>;

/** The four calls the section endpoints need. The input was validated by the section's own Zod schema. */
interface SectionDelegate {
  create(args: { data: Record<string, unknown> }): Promise<unknown>;
  findFirst(args: { where: Record<string, unknown> }): Promise<{ id: string } | null>;
  update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
  deleteMany(args: { where: Record<string, unknown> }): Promise<{ count: number }>;
}

@Injectable()
export class ProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  get(userId: string): Promise<FullProfile> {
    return this.prisma.profile.findUniqueOrThrow({ where: { userId }, include });
  }

  async update(userId: string, dto: ProfileDto): Promise<FullProfile> {
    await this.prisma.profile.update({ where: { userId }, data: dto });
    return this.get(userId);
  }

  async addItem(userId: string, section: Section, data: Record<string, unknown>) {
    const profile = await this.prisma.profile.findUniqueOrThrow({ where: { userId }, select: { id: true } });
    return this.delegate(section).create({ data: { ...this.prepare(section, data), profileId: profile.id } });
  }

  async updateItem(userId: string, section: Section, id: string, data: Record<string, unknown>) {
    const item = await this.delegate(section).findFirst({ where: { id, profile: { userId } } });
    if (!item) throw notFound('That entry');
    return this.delegate(section).update({ where: { id: item.id }, data: this.prepare(section, data) });
  }

  async removeItem(userId: string, section: Section, id: string): Promise<void> {
    const { count } = await this.delegate(section).deleteMany({ where: { id, profile: { userId } } });
    if (!count) throw notFound('That entry');
  }

  private prepare(section: Section, data: Record<string, unknown>): Record<string, unknown> {
    return section === 'skills' ? { ...data, normalizedName: normalize(String(data.name)) } : data;
  }

  private delegate(section: Section, db: PrismaService | Tx = this.prisma): SectionDelegate {
    const map = {
      education: db.education, experience: db.experience, skills: db.skill, projects: db.project, certifications: db.certification,
    };
    return map[section];
  }

  /** What is missing for applications. Shown to the user, never filled in for them. */
  completeness(p: FullProfile): { complete: boolean; missing: string[] } {
    const missing: string[] = [];
    if (!p.fullName) missing.push('Full name');
    if (!p.email) missing.push('Email');
    if (!p.phone) missing.push('Phone');
    if (!p.location) missing.push('Location');
    if (!p.skills.length) missing.push('At least one skill');
    if (!p.experience.length && !p.projects.length && !p.education.length) missing.push('Experience, projects or education');
    return { complete: missing.length === 0, missing };
  }
}

/** Compact facts for AI prompts. Contact details are left out because no prompt needs them. */
export function profileFacts(p: FullProfile, limit = 12): Record<string, unknown> {
  return {
    headline: p.headline ?? undefined,
    summary: p.summary?.slice(0, 600) ?? undefined,
    years: p.yearsExperience === null ? undefined : Number(p.yearsExperience),
    skills: p.skills.map((s) => s.name).slice(0, 60),
    experience: p.experience.slice(0, limit).map((e) => ({
      title: e.title, company: e.company, from: e.startDate ?? undefined, to: e.isCurrent ? 'present' : (e.endDate ?? undefined),
      did: e.highlights.slice(0, 5).map((h) => h.slice(0, 220)),
    })),
    projects: p.projects.slice(0, limit).map((x) => ({ name: x.name, tech: x.technologies, about: (x.description ?? x.highlights[0])?.slice(0, 220) })),
    education: p.education.slice(0, 4).map((e) => [e.degree, e.fieldOfStudy, e.institution].filter(Boolean).join(', ')),
    certifications: p.certifications.slice(0, 8).map((c) => c.name),
  };
}
