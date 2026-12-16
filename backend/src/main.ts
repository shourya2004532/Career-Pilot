import 'dotenv/config';
import 'reflect-metadata';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap-app.js';
import { loadEnv } from './common/env.js';

// Checked before Nest starts, so a bad setting gives one clear message.
try {
  loadEnv();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  logger: new ConsoleLogger({ json: process.env.NODE_ENV === 'production', logLevels: ['log', 'warn', 'error', 'fatal'] }),
});
const env = configureApp(app);
await app.listen(env.PORT, '0.0.0.0');
new Logger('Main').log(`CareerPilot API is listening on port ${env.PORT} (${env.NODE_ENV}). Public address: ${env.BACKEND_URL}`);
