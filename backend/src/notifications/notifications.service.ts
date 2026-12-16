import { Injectable } from '@nestjs/common';
import { notFound } from '../common/errors.js';
import type { NotificationType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Respects the user's switches. With a dedupe key, the same event notifies once. */
  async notify(
    userId: string,
    n: { type: NotificationType; title: string; body?: string; link?: string; dedupeKey?: string },
  ): Promise<void> {
    const pref = await this.prisma.jobPreference.findUnique({ where: { userId }, select: { notificationSettings: true } });
    const settings = (pref?.notificationSettings ?? {}) as Partial<Record<NotificationType, boolean>>;
    if (settings[n.type] === false) return;
    await this.prisma.notification.createMany({ data: [{ userId, ...n }], skipDuplicates: true });
  }

  async list(userId: string, unreadOnly: boolean) {
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId, ...(unreadOnly ? { readAt: null } : {}) }, orderBy: { createdAt: 'desc' }, take: 50,
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { items, unread };
  }

  async markRead(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.notification.updateMany({ where: { id, userId }, data: { readAt: new Date() } });
    if (!count) throw notFound('That notification');
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
  }
}
