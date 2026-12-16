import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { z } from 'zod';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { type CreateSourceDto, createSourceSchema, JobSourcesService, updateSourceSchema } from './job-sources.service.js';

const idPipe = new ZodPipe(uuid);
const THROTTLE = { default: { limit: 20, ttl: 60_000 } };

@Controller('job-sources')
export class JobSourcesController {
  constructor(private readonly sources: JobSourcesService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return { sources: await this.sources.list(user.id), types: this.sources.describe() };
  }

  @Throttle(THROTTLE)
  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(createSourceSchema)) dto: CreateSourceDto) {
    return this.sources.create(user.id, dto);
  }

  @Throttle(THROTTLE)
  @Post(':id/test')
  @HttpCode(200)
  test(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.sources.test(user.id, id);
  }

  @Patch(':id')
  @HttpCode(204)
  update(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(updateSourceSchema)) dto: z.infer<typeof updateSourceSchema>) {
    return this.sources.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.sources.remove(user.id, id);
  }
}
