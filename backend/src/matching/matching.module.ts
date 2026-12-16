import { Global, Module } from '@nestjs/common';
import { MatchingService } from './matching.service.js';

@Global()
@Module({ providers: [MatchingService], exports: [MatchingService] })
export class MatchingModule {}
