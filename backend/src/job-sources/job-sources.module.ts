import { Global, Module } from '@nestjs/common';
import { JobSourcesController } from './job-sources.controller.js';
import { JobSourcesService } from './job-sources.service.js';

@Global()
@Module({ controllers: [JobSourcesController], providers: [JobSourcesService], exports: [JobSourcesService] })
export class JobSourcesModule {}
