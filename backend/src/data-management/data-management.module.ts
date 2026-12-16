import { Body, Controller, Get, HttpCode, Module, Param, Post, Res, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthService } from '../auth/auth.service.js';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { DataManagementService } from './data-management.service.js';

const deleteSchema = z.object({ password: z.string().min(1).max(200) });
const STRICT = { default: { limit: 5, ttl: 60_000 } };

@Controller('data')
export class DataManagementController {
  constructor(
    private readonly data: DataManagementService,
    private readonly auth: AuthService,
  ) {}

  @Get('exports')
  list(@CurrentUser() user: AuthUser) {
    return this.data.list(user.id);
  }

  @Throttle(STRICT)
  @Post('exports')
  @HttpCode(202)
  start(@CurrentUser() user: AuthUser) {
    return this.data.start(user.id);
  }

  @Get('exports/:id/file')
  async file(@CurrentUser() user: AuthUser, @Param('id', new ZodPipe(uuid)) id: string, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(await this.data.open(user.id, id), { type: 'application/json', disposition: 'attachment; filename="careerpilot-export.json"' });
  }

  @Throttle(STRICT)
  @Post('delete-job-search')
  @HttpCode(200)
  async deleteJobSearch(@CurrentUser() user: AuthUser, @Body(new ZodPipe(deleteSchema)) dto: z.infer<typeof deleteSchema>) {
    await this.auth.assertPassword(user.id, dto.password);
    return this.data.deleteJobSearch(user.id);
  }
}

@Module({ controllers: [DataManagementController], providers: [DataManagementService] })
export class DataManagementModule {}
