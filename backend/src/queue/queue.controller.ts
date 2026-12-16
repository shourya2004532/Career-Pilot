import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { notFound } from '../common/errors.js';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { QueueJobStatus } from '../generated/prisma/enums.js';
import { QueueService } from './queue.service.js';

const query = z.object({ status: z.enum(QueueJobStatus).optional() });
const idPipe = new ZodPipe(uuid);

@Controller('tasks')
export class QueueController {
  constructor(private readonly queue: QueueService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    return this.queue.list(user.id, q.status);
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    const job = await this.queue.get(user.id, id);
    if (!job) throw notFound('That task');
    return { id: job.id, type: job.type, status: job.status, waitingFor: job.waitingFor, lastError: job.lastError, result: job.result };
  }

  @Post(':id/cancel')
  @HttpCode(204)
  cancel(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.queue.cancel(user.id, id);
  }

  @Post(':id/retry')
  @HttpCode(204)
  retry(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.queue.retry(user.id, id);
  }
}
