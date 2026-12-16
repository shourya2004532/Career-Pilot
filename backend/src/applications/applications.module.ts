import { Module } from '@nestjs/common';
import { ApplicationStatusService } from './application-status.service.js';
import { ApplicationsController } from './applications.controller.js';
import { ApplicationsService } from './applications.service.js';
import { AutomationWorkflow } from './automation.workflow.js';
import { FollowUpWorkflow } from './follow-up.workflow.js';
import { PreparationWorkflow } from './preparation.workflow.js';

@Module({
  controllers: [ApplicationsController],
  providers: [ApplicationsService, ApplicationStatusService, PreparationWorkflow, AutomationWorkflow, FollowUpWorkflow],
  exports: [ApplicationStatusService],
})
export class ApplicationsModule {}
