import { Module } from '@nestjs/common';
import { ApplicationsModule } from '../applications/applications.module.js';
import { CalendarModule } from '../calendar/calendar.module.js';
import { EmailAccountService } from './email-account.service.js';
import { EmailController } from './email.controller.js';
import { EmailService } from './email.service.js';
import { EmailWorkflows } from './email.workflows.js';
import { GmailClient } from './gmail.client.js';

@Module({ imports: [ApplicationsModule, CalendarModule], controllers: [EmailController], providers: [GmailClient, EmailAccountService, EmailService, EmailWorkflows] })
export class EmailModule {}
