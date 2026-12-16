import { Injectable } from '@nestjs/common';
import { AiBudgetService } from '../ai/ai-budget.service.js';
import { zonedParts, zonedTime } from '../common/time.js';
import type { ApplicationStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86_400_000;
const SENT: ApplicationStatus[] = ['APPLIED', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED'];

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly budget: AiBudgetService,
  ) {}

  async dashboard(userId: string) {
    const now = new Date();
    const { timezone } = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
    const pref = await this.prisma.jobPreference.findUniqueOrThrow({ where: { userId }, select: { minMatchScore: true, automationMode: true, roles: true } });
    const [jobs, newJobs, matched, byStatus, sent, interviewed, offered, upcoming, activity, topMatches, reviews, emailReviews, budget, setup, weekly] = await Promise.all([
      this.prisma.job.count({ where: { userId } }),
      this.prisma.job.count({ where: { userId, firstSeenAt: { gte: new Date(now.getTime() - 7 * DAY) } } }),
      this.prisma.job.count({ where: { userId, status: 'ACTIVE', match: { score: { gte: pref.minMatchScore } } } }),
      this.prisma.application.groupBy({ by: ['status'], where: { userId }, _count: true }),
      this.prisma.application.count({ where: { userId, OR: [{ appliedAt: { not: null } }, { status: { in: SENT } }] } }),
      this.reached(userId, 'INTERVIEW'),
      this.reached(userId, 'OFFER'),
      this.prisma.calendarEvent.findMany({
        where: { userId, status: { in: ['SCHEDULED', 'NEEDS_CONFIRMATION'] }, endsAt: { gte: now } }, orderBy: { startsAt: 'asc' }, take: 5,
        select: { id: true, title: true, type: true, status: true, startsAt: true, endsAt: true },
      }),
      this.prisma.applicationHistory.findMany({
        where: { application: { userId } }, orderBy: { createdAt: 'desc' }, take: 8,
        select: { id: true, fromStatus: true, toStatus: true, origin: true, createdAt: true, application: { select: { id: true, job: { select: { title: true, company: true } } } } },
      }),
      this.prisma.job.findMany({
        where: { userId, status: 'ACTIVE', application: { is: null }, match: { score: { gte: pref.minMatchScore } } }, orderBy: [{ match: { score: 'desc' } }, { firstSeenAt: 'desc' }], take: 5,
        select: { id: true, title: true, company: true, location: true, match: { select: { score: true } } },
      }),
      this.prisma.application.findMany({ where: { userId, status: 'PENDING_REVIEW' }, orderBy: { updatedAt: 'desc' }, take: 5, select: { id: true, reviewReasons: true, job: { select: { title: true, company: true } } } }),
      this.prisma.emailEvent.count({ where: { userId, reviewState: 'NEEDS_REVIEW' } }),
      this.budget.state(userId),
      this.setup(userId, pref.roles.length > 0),
      this.weeklyApplications(userId, now, timezone),
    ]);
    const count = (s: ApplicationStatus) => byStatus.find((b) => b.status === s)?._count ?? 0;
    return {
      jobs: { discovered: jobs, newThisWeek: newJobs, matched, minScore: pref.minMatchScore },
      applications: {
        total: byStatus.reduce((n, b) => n + b._count, 0), sent, interviewed, offered, rejected: count('REJECTED'), byStatus: Object.fromEntries(byStatus.map((b) => [b.status, b._count])),
      },
      upcoming, activity, topMatches, reviews, emailReviews, aiBudget: budget, automationMode: pref.automationMode, setup, weekly,
    };
  }

  /** Counts applications that reached a stage at any time, so a later rejection does not hide an interview. */
  private reached(userId: string, status: ApplicationStatus): Promise<number> {
    return this.prisma.application.count({ where: { userId, OR: [{ status }, { history: { some: { toStatus: status } } }] } });
  }

  private async setup(userId: string, hasRoles: boolean) {
    const [profile, resumes, sources, email] = await Promise.all([
      this.prisma.profile.findUniqueOrThrow({ where: { userId }, select: { fullName: true, _count: { select: { skills: true } } } }),
      this.prisma.resume.count({ where: { userId, kind: 'ORIGINAL' } }),
      this.prisma.jobSource.count({ where: { userId } }),
      this.prisma.emailAccount.count({ where: { userId, status: 'CONNECTED' } }),
    ]);
    return { profile: Boolean(profile.fullName) && profile._count.skills > 0, resume: resumes > 0, preferences: hasRoles, sources: sources > 0, email: email > 0 };
  }

  private async weeklyApplications(userId: string, now: Date, timezone: string) {
    const { year, month, day } = zonedParts(now, timezone);
    const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
    const monday = (weeksAgo: number) => {
      const d = new Date(Date.UTC(year, month - 1, day - weekday - 7 * weeksAgo));
      return zonedTime(timezone, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    };
    const starts = Array.from({ length: 8 }, (_, i) => monday(7 - i));
    const rows = await this.prisma.application.findMany({ where: { userId, appliedAt: { gte: starts[0] } }, select: { appliedAt: true } });
    return starts.map((start, i) => {
      const end = starts[i + 1] ?? new Date(now.getTime() + DAY);
      return { weekStart: start, applications: rows.filter((r) => r.appliedAt! >= start && r.appliedAt! < end).length };
    });
  }
}
