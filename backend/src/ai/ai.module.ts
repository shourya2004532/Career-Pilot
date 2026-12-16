import { Global, Module } from '@nestjs/common';
import { AiBudgetService } from './ai-budget.service.js';
import { AiCostService } from './ai-cost.service.js';
import { AiProvider } from './ai-provider.interface.js';
import { AiUsageService } from './ai-usage.service.js';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { AiCreditsProvider } from './aicredits.provider.js';

@Global()
@Module({
  controllers: [AiController],
  providers: [{ provide: AiProvider, useClass: AiCreditsProvider }, AiService, AiUsageService, AiCostService, AiBudgetService],
  exports: [AiService, AiBudgetService],
})
export class AiModule {}
