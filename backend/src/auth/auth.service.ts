import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../common/audit.service.js';
import { safeEqual, sha256 } from '../common/crypto.service.js';
import { ENV, type Env } from '../common/env.js';
import { DomainError } from '../common/errors.js';
import type { AuthUser } from '../common/request-context.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService } from '../users/users.service.js';
import type { BootstrapDto, ChangePasswordDto, LoginDto } from './auth.dto.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface ClientInfo {
  ip: string;
  userAgent?: string;
}

interface TokenClaims {
  sub: string;
  sid: string;
  typ: 'access' | 'refresh';
}

/** Two tabs may refresh at the same moment. The loser gets a plain 401 in this window, not a revoked session. */
const ROTATION_GRACE_MS = 15_000;
const invalidSession = () => new DomainError('SESSION_INVALID', 'Your session has ended. Log in again.', 401);

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ------------------------------------------------------------ first account

  async bootstrapAvailable(): Promise<boolean> {
    if (!this.env.BOOTSTRAP_SECRET) return false;
    const [config, users] = await Promise.all([
      this.prisma.appConfig.findUnique({ where: { id: 1 } }),
      this.prisma.user.count(),
    ]);
    return !config?.bootstrapCompletedAt && users === 0;
  }

  async bootstrap(secret: string | undefined, dto: BootstrapDto, client: ClientInfo): Promise<{ email: string }> {
    const unavailable = () => new DomainError('BOOTSTRAP_UNAVAILABLE', 'Account creation is not available.', 403);
    if (!(await this.bootstrapAvailable())) throw unavailable();
    if (!secret || !safeEqual(secret, this.env.BOOTSTRAP_SECRET)) {
      await this.audit.record({ action: 'bootstrap.rejected', ip: client.ip });
      throw new DomainError('BOOTSTRAP_REJECTED', 'The bootstrap secret is not correct.', 403);
    }
    return this.createFirstAccount(dto, client);
  }

  /** Shared by the HTTP endpoint and the command-line tool. */
  async createFirstAccount(dto: BootstrapDto, client: ClientInfo): Promise<{ email: string }> {
    const passwordHash = await this.users.hashPassword(dto.password);
    const user = await this.prisma.$transaction(async (tx) => {
      // Holds the configuration row, so a second attempt waits here and then sees the result of the first.
      const rows = await tx.$queryRaw<{ done: Date | null }[]>`
        SELECT "bootstrapCompletedAt" AS done FROM "AppConfig" WHERE "id" = 1 FOR UPDATE`;
      if (!rows[0] || rows[0].done) {
        throw new DomainError('BOOTSTRAP_UNAVAILABLE', 'Account creation is not available.', 403);
      }
      const created = await this.users.createFirstUser(tx, {
        email: dto.email,
        passwordHash,
        fullName: dto.fullName,
        budget: this.env.AI_MONTHLY_BUDGET,
      });
      await tx.appConfig.update({ where: { id: 1 }, data: { bootstrapCompletedAt: new Date() } });
      return created;
    });
    await this.audit.record({ action: 'bootstrap.completed', userId: user.id, ip: client.ip });
    return { email: user.email };
  }

  // ------------------------------------------------------------ login

  async login(dto: LoginDto, client: ClientInfo): Promise<TokenPair> {
    const email = dto.email.toLowerCase();
    // Per address first. The wider per-account limit catches guessing spread over many addresses.
    const keys = [sha256(`${email}|${client.ip}`), sha256(email)] as const;
    await this.assertNotThrottled(keys[0], this.env.LOGIN_MAX_FAILURES);
    await this.assertNotThrottled(keys[1], this.env.LOGIN_MAX_FAILURES * 10);
    const user = await this.users.findByEmail(dto.email);
    const ok = await this.users.verifyPassword(user, dto.password);
    await this.prisma.loginAttempt.createMany({ data: keys.map((keyHash) => ({ keyHash, success: ok })) });
    if (!ok || !user) {
      await this.audit.record({ action: 'login.failed', userId: user?.id, ip: client.ip });
      throw new DomainError('LOGIN_FAILED', 'The email or password is not correct.', 401);
    }
    await this.audit.record({ action: 'login.succeeded', userId: user.id, ip: client.ip });
    return this.createSession(user.id, client);
  }

  private async assertNotThrottled(key: string, limit: number): Promise<void> {
    const since = new Date(Date.now() - this.env.LOGIN_WINDOW_MINUTES * 60_000);
    const lastSuccess = await this.prisma.loginAttempt.findFirst({
      where: { keyHash: key, success: true, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
    });
    const failures = await this.prisma.loginAttempt.findMany({
      where: { keyHash: key, success: false, createdAt: { gt: lastSuccess?.createdAt ?? since } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    const oldest = failures.at(-1);
    if (failures.length >= limit && oldest) {
      const waitMs = oldest.createdAt.getTime() + this.env.LOGIN_WINDOW_MINUTES * 60_000 - Date.now();
      const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
      throw new DomainError('LOGIN_THROTTLED', `Too many failed logins. Try again in ${minutes} min.`, 429);
    }
  }

  // ------------------------------------------------------------ sessions

  private async createSession(userId: string, client: ClientInfo): Promise<TokenPair> {
    const id = randomUUID();
    const tokens = await this.sign(userId, id);
    await this.prisma.session.create({
      data: {
        id,
        userId,
        refreshTokenHash: sha256(tokens.refreshToken),
        expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
        ipAddress: client.ip,
        userAgent: client.userAgent?.slice(0, 300),
      },
    });
    return tokens;
  }

  private async sign(userId: string, sessionId: string): Promise<TokenPair> {
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync({ sid: sessionId, typ: 'access' }, {
        secret: this.env.JWT_SECRET, subject: userId, expiresIn: this.env.ACCESS_TOKEN_TTL_MINUTES * 60, jwtid: randomUUID(),
      }),
      this.jwt.signAsync({ sid: sessionId, typ: 'refresh' }, {
        secret: this.env.JWT_REFRESH_SECRET, subject: userId, expiresIn: this.env.REFRESH_TOKEN_TTL_DAYS * 86_400, jwtid: randomUUID(),
      }),
    ]);
    return { accessToken, refreshToken };
  }

  private async verify(token: string, typ: TokenClaims['typ']): Promise<TokenClaims | null> {
    try {
      const claims = await this.jwt.verifyAsync<TokenClaims>(token, {
        secret: typ === 'access' ? this.env.JWT_SECRET : this.env.JWT_REFRESH_SECRET,
        algorithms: ['HS256'],
      });
      return claims.typ === typ ? claims : null;
    } catch {
      return null;
    }
  }

  /** Checks the session row too, so logout and password changes take effect at once. */
  async authenticate(accessToken: string | undefined): Promise<AuthUser | null> {
    if (!accessToken) return null;
    const claims = await this.verify(accessToken, 'access');
    if (!claims) return null;
    const session = await this.prisma.session.findFirst({
      where: { id: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    return session ? { id: claims.sub, sessionId: claims.sid } : null;
  }

  async refresh(refreshToken: string | undefined): Promise<TokenPair> {
    const claims = refreshToken ? await this.verify(refreshToken, 'refresh') : null;
    if (!claims || !refreshToken) throw invalidSession();
    const presented = sha256(refreshToken);
    const next = await this.sign(claims.sub, claims.sid);
    // The hash in the WHERE clause makes rotation atomic: of two concurrent refreshes, one wins.
    const rotated = await this.prisma.session.updateMany({
      where: { id: claims.sid, refreshTokenHash: presented, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { refreshTokenHash: sha256(next.refreshToken), previousTokenHash: presented, rotatedAt: new Date() },
    });
    if (rotated.count === 1) return next;

    const session = await this.prisma.session.findUnique({ where: { id: claims.sid } });
    const inGrace =
      session?.previousTokenHash === presented && Date.now() - session.rotatedAt.getTime() < ROTATION_GRACE_MS;
    if (session && !session.revokedAt && !inGrace) {
      // An old refresh token was used again, so it may have been stolen.
      await this.prisma.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date(), revokedReason: 'refresh-token-reuse' },
      });
      await this.audit.record({ action: 'session.reuse_detected', userId: session.userId, entity: 'Session', entityId: session.id });
    }
    throw invalidSession();
  }

  async logout(tokens: { access?: string; refresh?: string }): Promise<void> {
    const claims =
      (tokens.refresh ? await this.verify(tokens.refresh, 'refresh') : null) ??
      (tokens.access ? await this.verify(tokens.access, 'access') : null);
    if (!claims) return;
    await this.prisma.session.updateMany({
      where: { id: claims.sid, userId: claims.sub, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'logout' },
    });
    await this.audit.record({ action: 'logout', userId: claims.sub });
  }

  async changePassword(user: AuthUser, dto: ChangePasswordDto): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await this.users.verifyPassword(row, dto.currentPassword))) {
      throw new DomainError('WRONG_PASSWORD', 'The current password is not correct.', 403);
    }
    await this.setPassword(user.id, dto.newPassword, user.sessionId);
    await this.audit.record({ action: 'password.changed', userId: user.id });
  }

  /** Ends every session except the one given. */
  async setPassword(userId: string, password: string, keepSessionId?: string): Promise<void> {
    const passwordHash = await this.users.hashPassword(password);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: new Date() } }),
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) },
        data: { revokedAt: new Date(), revokedReason: 'password-changed' },
      }),
    ]);
  }

  async assertPassword(userId: string, password: string): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.users.verifyPassword(row, password))) {
      throw new DomainError('WRONG_PASSWORD', 'The password is not correct.', 403);
    }
  }
}
