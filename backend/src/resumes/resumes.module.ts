import { Module } from '@nestjs/common';
import { ResumeWorkflows } from './resume.workflows.js';
import { ResumesController } from './resumes.controller.js';
import { ResumesService } from './resumes.service.js';

@Module({ controllers: [ResumesController], providers: [ResumesService, ResumeWorkflows], exports: [ResumesService] })
export class ResumesModule {}
