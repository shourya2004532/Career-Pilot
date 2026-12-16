import { Module } from '@nestjs/common';
import { DiscoveryWorkflow } from './discovery.workflow.js';
import { JobIngestService } from './job-ingest.service.js';
import { JobsController } from './jobs.controller.js';
import { JobsService } from './jobs.service.js';

@Module({ controllers: [JobsController], providers: [JobsService, JobIngestService, DiscoveryWorkflow] })
export class JobsModule {}
