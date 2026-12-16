import { Injectable } from '@nestjs/common';
import { restrictedPlatform } from '../automation/host-policy.js';
import { AuditService } from '../common/audit.service.js';
import { DomainError, notFound } from '../common/errors.js';
import { normalize } from '../common/text.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AutomationModeDto, HostPermissionDto, PreferencesDto, SavedAnswerDto } from './preferences.dto.js';

@Injectable()
export class PreferencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  get(userId: string) {
    return this.prisma.jobPreference.findUniqueOrThrow({ where: { userId } });
  }

  async update(userId: string, dto: PreferencesDto) {
    const next = { ...(await this.get(userId)), ...dto };
    const total = next.weightSkills + next.weightExperience + next.weightRole + next.weightLocation + next.weightSalary;
    if (total !== 100) throw new DomainError('WEIGHTS_TOTAL', `The five match weights must add up to 100. They add up to ${total}.`);
    return this.prisma.jobPreference.update({ where: { userId }, data: dto });
  }

  async setAutomationMode(userId: string, dto: AutomationModeDto) {
    if (dto.mode === 'AUTOMATIC' && !dto.confirmAutomatic) {
      throw new DomainError('CONFIRMATION_REQUIRED', 'Confirm that CareerPilot may submit applications without asking you first.');
    }
    await this.audit.record({ action: 'automation.mode_changed', userId, metadata: { mode: dto.mode } });
    return this.prisma.jobPreference.update({
      where: { userId },
      data: { automationMode: dto.mode, automaticConsentAt: dto.mode === 'AUTOMATIC' ? new Date() : null },
    });
  }

  listHosts(userId: string) {
    return this.prisma.automationHostPermission.findMany({ where: { userId }, orderBy: { host: 'asc' } });
  }

  async allowHost(userId: string, dto: HostPermissionDto) {
    const platform = restrictedPlatform(dto.host);
    if (platform) {
      throw new DomainError('HOST_RESTRICTED', `${platform.name} cannot be automated. ${platform.reason}`, 403);
    }
    await this.audit.record({ action: 'automation.host_allowed', userId, metadata: { host: dto.host, level: dto.level } });
    const data = { level: dto.level, basis: dto.basis, confirmedAt: new Date() };
    return this.prisma.automationHostPermission.upsert({
      where: { userId_host: { userId, host: dto.host } },
      create: { userId, host: dto.host, ...data },
      update: data,
    });
  }

  async removeHost(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.automationHostPermission.deleteMany({ where: { id, userId } });
    if (!count) throw notFound('That site');
  }

  listAnswers(userId: string) {
    return this.prisma.savedAnswer.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } });
  }

  saveAnswer(userId: string, dto: SavedAnswerDto) {
    const normalizedQuestion = normalize(dto.question);
    const data = { question: dto.question, category: dto.category, answer: dto.answer };
    return this.prisma.savedAnswer.upsert({
      where: { userId_normalizedQuestion: { userId, normalizedQuestion } },
      create: { userId, normalizedQuestion, ...data },
      update: data,
    });
  }

  async removeAnswer(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.savedAnswer.deleteMany({ where: { id, userId } });
    if (!count) throw notFound('That answer');
  }
}
