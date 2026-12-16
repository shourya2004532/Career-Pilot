import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { pageQuery } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { WorkflowType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

const query = z.object({ ...pageQuery, workflow: z.enum(WorkflowType).optional(), subjectId: z.string().max(64).optional() });

@Controller('executions')
export class LanggraphController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    const where = { userId: user.id, workflow: q.workflow, subjectId: q.subjectId };
    const [items, total] = await Promise.all([
      this.prisma.agentExecution.findMany({ where, orderBy: { startedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.agentExecution.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
}
