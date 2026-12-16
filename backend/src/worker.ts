import 'dotenv/config';
import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

/**
 * The worker without the HTTP server, for a later move to a Render Background Worker.
 * Set WORKER_ENABLED=false and SCHEDULER_ENABLED=false on the web service then. Note that a
 * persistent disk belongs to one service; see docs/ARCHITECTURE.md before splitting.
 */
const app = await NestFactory.createApplicationContext(AppModule, { logger: new ConsoleLogger({ json: process.env.NODE_ENV === 'production' }) });
app.enableShutdownHooks();
