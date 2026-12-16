import { Global, Module } from '@nestjs/common';
import { LanggraphController } from './langgraph.controller.js';
import { WorkflowRunner } from './workflow-runner.service.js';

@Global()
@Module({ controllers: [LanggraphController], providers: [WorkflowRunner], exports: [WorkflowRunner] })
export class LanggraphModule {}
