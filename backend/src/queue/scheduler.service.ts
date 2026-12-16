import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ENV, type Env } from '../common/env.js';
import { errorMessage } from '../common/errors.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueueService } from './queue.service.js';

const HOUR = 3_600_000;

/**
 * Turns time into queue rows. Each period has its own key, so a restart, a second
 * instance or a late tick can never create the same scheduled job twice.
 */
@Injectable()
export class SchedulerService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Scheduler');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.env.SCHEDULER_ENABLED) return;
    const tick = () => void this.tick().catch((e: unknown) => this.logger.error(`Tick failed: ${errorMessage(e)}`));
    this.timer = setInterval(tick, 60_000);
    setTimeout(tick, 5_000).unref();
  }

  beforeApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    const users = await this.prisma.user.findMany({
      select: {
        id: true,
        preference: { select: { discoveryEnabled: true, discoveryIntervalHours: true, emailSyncIntervalMinutes: true } },
        _count: { select: { jobSources: { where: { enabled: true } } } },
        emailAccounts: { where: { status: 'CONNECTED' }, select: { id: true } },
      },
    });
    const slot = (ms: number) => Math.floor(now.getTime() / ms);

    for (const user of users) {
      const pref = user.preference;
      if (pref?.discoveryEnabled && user._count.jobSources > 0) {
        await this.queue.enqueueOnce(`scheduled:discovery:${user.id}:${pref.discoveryIntervalHours}h:${slot(pref.discoveryIntervalHours * HOUR)}`, {
          userId: user.id, type: 'JOB_DISCOVERY',
        });
      }
      for (const account of user.emailAccounts) {
        const ms = (pref?.emailSyncIntervalMinutes ?? 30) * 60_000;
        await this.queue.enqueueOnce(`scheduled:email:${account.id}:${ms}:${slot(ms)}`, {
          userId: user.id, type: 'EMAIL_SYNC', payload: { accountId: account.id },
        });
      }
      await this.queue.enqueueOnce(`scheduled:followup:${user.id}:${slot(24 * HOUR)}`, { userId: user.id, type: 'FOLLOW_UP_SUGGESTIONS' });
      await this.queue.enqueueOnce(`scheduled:maintenance:${user.id}:${slot(24 * HOUR)}`, { userId: user.id, type: 'MAINTENANCE', priority: -5 });
    }
    await this.sendReminders(now);
  }

  private async sendReminders(now: Date): Promise<void> {
    const due = await this.prisma.calendarEvent.findMany({
      where: {
        status: 'SCHEDULED', reminderMinutes: { not: null }, reminderSentAt: null,
        startsAt: { gt: now, lte: new Date(now.getTime() + 14 * 24 * HOUR) },
      },
    });
    for (const event of due) {
      if (event.startsAt.getTime() - (event.reminderMinutes ?? 0) * 60_000 > now.getTime()) continue;
      const claimed = await this.prisma.calendarEvent.updateMany({
        where: { id: event.id, reminderSentAt: null }, data: { reminderSentAt: now },
      });
      if (!claimed.count) continue;
      await this.notifications.notify(event.userId, {
        type: 'REMINDER', title: event.title, body: `Starts ${event.startsAt.toISOString()}`, link: `/calendar?event=${event.id}`,
        dedupeKey: `reminder:${event.id}:${event.startsAt.getTime()}`,
      });
    }
  }
}
