import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { reqText, uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { ResumesService } from './resumes.service.js';

const uploadSchema = z.object({ resumeId: uuid.optional(), name: z.string().trim().max(120).optional() });
const updateSchema = z.object({ name: reqText(120).optional(), isDefault: z.literal(true).optional() });
const fileQuery = z.object({ download: z.enum(['true', 'false']).default('false') });
const tailorSchema = z.object({ jobId: uuid });
const idPipe = new ZodPipe(uuid);

@Controller('resumes')
export class ResumesController {
  constructor(private readonly resumes: ResumesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.resumes.list(user.id);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  // A hard ceiling while reading; the configured limit is applied in validateResumeFile.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20_000_000, files: 1, fields: 5 } }))
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body(new ZodPipe(uploadSchema)) dto: z.infer<typeof uploadSchema>,
  ) {
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Choose a PDF or DOCX file.' });
    return this.resumes.upload(user.id, file, dto);
  }

  @Post('tailor')
  tailor(@CurrentUser() user: AuthUser, @Body(new ZodPipe(tailorSchema)) dto: z.infer<typeof tailorSchema>) {
    return this.resumes.tailor(user.id, dto.jobId);
  }

  @Get('versions/:id')
  details(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.resumes.details(user.id, id);
  }

  @Get('versions/:id/file')
  async file(
    @CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Query(new ZodPipe(fileQuery)) q: z.infer<typeof fileQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.resumes.open(user.id, id);
    res.setHeader('Cache-Control', 'private, no-store');
    const inline = q.download === 'false' && f.mimeType === 'application/pdf';
    return new StreamableFile(f.stream, {
      type: f.mimeType, length: f.sizeBytes, disposition: `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    });
  }

  @Post('versions/:id/analyze')
  analyze(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.resumes.reanalyze(user.id, id);
  }

  @Post('versions/:id/import')
  @HttpCode(200)
  importToProfile(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.resumes.importToProfile(user.id, id);
  }

  @Patch(':id')
  @HttpCode(204)
  update(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(updateSchema)) dto: z.infer<typeof updateSchema>) {
    return this.resumes.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.resumes.remove(user.id, id);
  }
}
