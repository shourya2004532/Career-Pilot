import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { type JobQuery, jobQuerySchema, jobStatusSchema, type ManualJobDto, manualJobSchema, rematchSchema } from './jobs.dto.js';
import { JobsService } from './jobs.service.js';

const idPipe = new ZodPipe(uuid);

@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(jobQuerySchema)) q: JobQuery) {
    return this.jobs.list(user.id, q);
  }

  @Post()
  add(@CurrentUser() user: AuthUser, @Body(new ZodPipe(manualJobSchema)) dto: ManualJobDto) {
    return this.jobs.addManually(user.id, dto);
  }

  @Post('discover')
  @HttpCode(202)
  discover(@CurrentUser() user: AuthUser) {
    return this.jobs.discover(user.id);
  }

  @Post('rematch')
  @HttpCode(202)
  rematch(@CurrentUser() user: AuthUser, @Body(new ZodPipe(rematchSchema)) dto: z.infer<typeof rematchSchema>) {
    return this.jobs.rematch(user.id, dto.jobId);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.jobs.get(user.id, id);
  }

  @Patch(':id/status')
  @HttpCode(204)
  setStatus(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(jobStatusSchema)) dto: z.infer<typeof jobStatusSchema>) {
    return this.jobs.setStatus(user.id, id, dto.status);
  }
}
