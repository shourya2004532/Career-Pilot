import { Global, Module } from '@nestjs/common';
import { JobRegistry } from './job-registry.js';
import { MaintenanceService } from './maintenance.service.js';
import { QueueController } from './queue.controller.js';
import { QueueService } from './queue.service.js';
import { SchedulerService } from './scheduler.service.js';
import { WorkerService } from './worker.service.js';

@Global()
@Module({
  controllers: [QueueController],
  providers: [JobRegistry, QueueService, WorkerService, SchedulerService, MaintenanceService],
  exports: [JobRegistry, QueueService, WorkerService, SchedulerService],
})
export class QueueModule {}
