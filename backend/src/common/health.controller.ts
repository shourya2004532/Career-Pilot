import { Controller, Get, Inject, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkerService } from '../queue/worker.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ENV, type Env } from './env.js';
import { Public } from './request-context.js';

const ok = (p: Promise<unknown>) => p.then(() => true, () => false);

@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly worker: WorkerService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Render's health check. Fails only for problems that a restart or a rollback could fix. */
  @Public()
  @Get()
  async check(@Res({ passthrough: true }) res: Response) {
    const [database, storage] = await Promise.all([ok(this.prisma.$queryRaw`SELECT 1`), ok(this.storage.check())]);
    const healthy = database && storage;
    res.status(healthy ? 200 : 503);
    return { status: healthy ? 'ok' : 'failing', database, storage };
  }

  /** Which integrations are configured, for the Settings page. Says nothing about secrets beyond "set". */
  @Get('details')
  details() {
    return {
      worker: this.worker.status(), schedulerEnabled: this.env.SCHEDULER_ENABLED, automationEnabled: this.env.AUTOMATION_ENABLED, bootstrapSecretSet: Boolean(this.env.BOOTSTRAP_SECRET),
      integrations: {
        ai: Boolean(this.env.AICREDITS_API_KEY && this.env.AICREDITS_MODEL), gmail: Boolean(this.env.GOOGLE_CLIENT_ID), adzuna: Boolean(this.env.ADZUNA_APP_ID && this.env.ADZUNA_APP_KEY),
      },
    };
  }
}
