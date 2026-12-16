import { Controller, Get, Module } from '@nestjs/common';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { AnalyticsService } from './analytics.service.js';

@Controller('dashboard')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get()
  dashboard(@CurrentUser() user: AuthUser) {
    return this.analytics.dashboard(user.id);
  }
}

@Module({ controllers: [AnalyticsController], providers: [AnalyticsService] })
export class AnalyticsModule {}
