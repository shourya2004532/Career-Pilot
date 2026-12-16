import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ENV, type Env } from '../common/env.js';
import { DomainError } from '../common/errors.js';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { EmailAccountService } from './email-account.service.js';
import { type CorrectDto, correctSchema, EmailService, listEmailsSchema } from './email.service.js';

const VERIFIER_COOKIE = 'cp_gmail';
const callbackQuery = z.object({ code: z.string().max(2000).optional(), state: z.string().max(4000).optional(), error: z.string().max(200).optional() });
const idPipe = new ZodPipe(uuid);

@Controller('email')
export class EmailController {
  constructor(
    private readonly accounts: EmailAccountService,
    private readonly emails: EmailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('accounts')
  status(@CurrentUser() user: AuthUser) {
    return this.accounts.status(user.id);
  }

  @Post('gmail/connect')
  @HttpCode(200)
  async connect(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    const { url, verifier } = await this.accounts.begin(user.id, user.sessionId);
    // Lax, because Google sends the browser back with a top-level navigation from another site.
    res.cookie(VERIFIER_COOKIE, verifier, { httpOnly: true, secure: this.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/email/gmail', maxAge: 600_000 });
    return { url };
  }

  /** Google redirects the browser here. It always ends on the Email page, with the result in the address. */
  @Get('gmail/callback')
  async callback(@CurrentUser() user: AuthUser, @Query(new ZodPipe(callbackQuery)) q: z.infer<typeof callbackQuery>, @Req() req: Request, @Res() res: Response) {
    res.clearCookie(VERIFIER_COOKIE, { path: '/api/email/gmail' });
    const back = (params: Record<string, string>) => res.redirect(302, `${this.env.FRONTEND_URL[0]}/email?${new URLSearchParams(params).toString()}`);
    if (q.error || !q.code || !q.state) return back({ gmail: 'cancelled' });
    try {
      await this.accounts.complete(user.id, user.sessionId, { code: q.code, state: q.state, verifier: (req.cookies as Record<string, string | undefined>)[VERIFIER_COOKIE] });
      return back({ gmail: 'connected' });
    } catch (e) {
      if (e instanceof DomainError) return back({ gmail: 'failed', reason: e.code });
      throw e;
    }
  }

  @Post('accounts/:id/sync')
  @HttpCode(202)
  sync(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.accounts.sync(user.id, id);
  }

  @Post('accounts/:id/disconnect')
  @HttpCode(204)
  disconnect(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.accounts.disconnect(user.id, id);
  }

  @Get('events')
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(listEmailsSchema)) q: z.infer<typeof listEmailsSchema>) {
    return this.emails.list(user.id, q);
  }

  @Post('events/:id/correct')
  @HttpCode(204)
  correct(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(correctSchema)) dto: CorrectDto) {
    return this.emails.correct(user.id, id, dto);
  }

  @Post('events/:id/ignore')
  @HttpCode(204)
  ignore(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.emails.ignore(user.id, id);
  }
}
