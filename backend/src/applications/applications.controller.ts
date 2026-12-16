import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  type AnswersDto, answersSchema, type CreateDto, createSchema, type ListDto, listSchema, type ResolveDto, resolveSchema, type RunDto, runSchema,
  type StatusDto, statusSchema, type UpdateDto, updateSchema,
} from './applications.dto.js';
import { ApplicationsService } from './applications.service.js';

const idPipe = new ZodPipe(uuid);

@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(listSchema)) q: ListDto) {
    return this.applications.list(user.id, q);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(createSchema)) dto: CreateDto) {
    return this.applications.create(user.id, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.applications.get(user.id, id);
  }

  @Patch(':id')
  @HttpCode(204)
  update(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(updateSchema)) dto: UpdateDto) {
    return this.applications.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.applications.remove(user.id, id);
  }

  @Post(':id/status')
  @HttpCode(200)
  async setStatus(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(statusSchema)) dto: StatusDto) {
    await this.applications.setStatus(user.id, id, dto);
    return this.applications.get(user.id, id);
  }

  @Post(':id/prepare')
  @HttpCode(202)
  prepare(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.applications.prepare(user.id, id);
  }

  @Put(':id/answers')
  answers(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(answersSchema)) dto: AnswersDto) {
    return this.applications.saveAnswers(user.id, id, dto);
  }

  @Post(':id/run')
  @HttpCode(202)
  run(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(runSchema)) dto: RunDto) {
    return this.applications.run(user.id, id, dto);
  }

  @Post(':id/attempts/:attemptId/resolve')
  @HttpCode(204)
  resolve(
    @CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Param('attemptId', idPipe) attemptId: string, @Body(new ZodPipe(resolveSchema)) dto: ResolveDto,
  ) {
    return this.applications.resolveAttempt(user.id, id, attemptId, dto);
  }

  @Get(':id/attempts/:attemptId/screenshot')
  async screenshot(
    @CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Param('attemptId', idPipe) attemptId: string, @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(await this.applications.screenshot(user.id, id, attemptId), { type: 'image/png' });
  }
}
