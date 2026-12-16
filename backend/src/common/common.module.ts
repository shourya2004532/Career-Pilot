import { Global, Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from './audit.service.js';
import { CryptoService } from './crypto.service.js';
import { ENV, loadEnv } from './env.js';
import { SafeHttpService } from './safe-http.service.js';

const providers = [PrismaService, CryptoService, AuditService, SafeHttpService];

@Global()
@Module({
  providers: [{ provide: ENV, useFactory: () => loadEnv() }, ...providers],
  exports: [ENV, ...providers],
})
export class CommonModule {}
