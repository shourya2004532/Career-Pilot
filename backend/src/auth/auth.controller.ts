import { Body, Controller, Get, Headers, HttpCode, Inject, Patch, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ENV, type Env } from '../common/env.js';
import { DomainError } from '../common/errors.js';
import { type AuthUser, CurrentUser, Public } from '../common/request-context.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { UsersService } from '../users/users.service.js';
import {
  type AccountDto, accountSchema, type BootstrapDto, bootstrapSchema, type ChangePasswordDto, changePasswordSchema, type LoginDto, loginSchema,
} from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { ACCESS_COOKIE, clearAuthCookies, REFRESH_COOKIE, setAuthCookies } from './cookies.js';

const client = (req: Request) => ({ ip: req.ip ?? 'unknown', userAgent: req.headers['user-agent'] });
const STRICT = { default: { limit: 10, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Throttle(STRICT)
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginSchema)) dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    setAuthCookies(res, this.env, await this.auth.login(dto, client(req)));
    return { ok: true };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = req.cookies as Record<string, string | undefined>;
    setAuthCookies(res, this.env, await this.auth.refresh(cookies[REFRESH_COOKIE]));
    return { ok: true };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = req.cookies as Record<string, string | undefined>;
    await this.auth.logout({ access: cookies[ACCESS_COOKIE], refresh: cookies[REFRESH_COOKIE] });
    clearAuthCookies(res, this.env);
    return { ok: true };
  }

  /** Exists only to give a definite answer. There is no registration code behind it. */
  @Public()
  @Throttle(STRICT)
  @Post('register')
  register(): never {
    throw new DomainError('REGISTRATION_DISABLED', 'CareerPilot runs in single-user mode. Registration is disabled.', 403);
  }

  /** Works once, on an empty database, with the server-side secret. See docs/SECURITY.md. */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('bootstrap')
  bootstrap(
    @Headers('x-bootstrap-secret') secret: string | undefined,
    @Body(new ZodPipe(bootstrapSchema)) dto: BootstrapDto,
    @Req() req: Request,
  ) {
    return this.auth.bootstrap(secret, dto, client(req));
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.users.get(user.id);
  }

  @Patch('me')
  updateAccount(@CurrentUser() user: AuthUser, @Body(new ZodPipe(accountSchema)) dto: AccountDto) {
    return this.users.updateTimezone(user.id, dto.timezone);
  }

  @Throttle(STRICT)
  @Post('password')
  @HttpCode(200)
  async changePassword(@CurrentUser() user: AuthUser, @Body(new ZodPipe(changePasswordSchema)) dto: ChangePasswordDto) {
    await this.auth.changePassword(user, dto);
    return { ok: true };
  }
}
