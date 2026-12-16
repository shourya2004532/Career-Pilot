import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AiModule } from './ai/ai.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { ApplicationsModule } from './applications/applications.module.js';
import { AuthGuard, OriginGuard } from './auth/auth.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { AutomationModule } from './automation/automation.module.js';
import { CalendarModule } from './calendar/calendar.module.js';
import { CommonModule } from './common/common.module.js';
import { ENV, type Env } from './common/env.js';
import { HealthController } from './common/health.controller.js';
import { AllExceptionsFilter } from './common/http-exception.filter.js';
import { DataManagementModule } from './data-management/data-management.module.js';
import { EmailModule } from './email/email.module.js';
import { JobSourcesModule } from './job-sources/job-sources.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { LanggraphModule } from './langgraph/langgraph.module.js';
import { MatchingModule } from './matching/matching.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PreferencesModule } from './preferences/preferences.module.js';
import { ProfilesModule } from './profiles/profiles.module.js';
import { QueueModule } from './queue/queue.module.js';
import { ResumesModule } from './resumes/resumes.module.js';
import { StorageModule } from './storage/storage.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    CommonModule, StorageModule,
    ThrottlerModule.forRootAsync({ inject: [ENV], useFactory: (env: Env) => ({ throttlers: [{ ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE }] }) }),
    UsersModule, AuthModule, NotificationsModule, QueueModule, LanggraphModule, AiModule, ProfilesModule, PreferencesModule, ResumesModule, JobSourcesModule, MatchingModule, JobsModule,
    AutomationModule, ApplicationsModule, CalendarModule, EmailModule, AnalyticsModule, DataManagementModule,
  ],
  controllers: [HealthController],
  // Guards run in this order: rate limit, request origin, login.
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
