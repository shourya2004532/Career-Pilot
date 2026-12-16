import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ENV, type Env } from '../common/env.js';
import { DomainError } from '../common/errors.js';
import { type AuthedRequest, IS_PUBLIC } from '../common/request-context.js';
import { ACCESS_COOKIE } from './cookies.js';
import { AuthService } from './auth.service.js';

/** Registered globally: every route is private unless it is marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const cookies = req.cookies as Record<string, string | undefined>;
    const user = await this.auth.authenticate(cookies[ACCESS_COOKIE]);
    if (!user) throw new DomainError('UNAUTHENTICATED', 'Log in to continue.', 401);
    req.user = user;
    return true;
  }
}

/** Cookies are sent automatically, so state-changing requests must prove they come from our own frontend. */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    const origin = req.headers.origin;
    const allowed = origin ? this.env.FRONTEND_URL.includes(origin) : req.headers['sec-fetch-site'] !== 'cross-site';
    if (!allowed) throw new DomainError('ORIGIN_REJECTED', 'This request did not come from the CareerPilot site.', 403);
    return true;
  }
}
