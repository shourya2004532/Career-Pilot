import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../common/audit.service.js';
import { CryptoService, safeEqual } from '../common/crypto.service.js';
import { ENV, type Env } from '../common/env.js';
import { DomainError, notFound } from '../common/errors.js';
import type { EmailAccount } from '../generated/prisma/client.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueueService } from '../queue/queue.service.js';
import { GMAIL_SCOPE, GmailAuthError, GmailClient } from './gmail.client.js';

const context = (userId: string, email: string) => `gmail:${userId}:${email}`;

@Injectable()
export class EmailAccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gmail: GmailClient,
    private readonly crypto: CryptoService,
    private readonly jwt: JwtService,
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async status(userId: string) {
    const accounts = await this.prisma.emailAccount.findMany({
      where: { userId, status: { not: 'DISCONNECTED' } }, select: { id: true, emailAddress: true, status: true, lastSyncedAt: true, lastError: true, createdAt: true },
    });
    return { configured: this.gmail.configured, accounts };
  }

  /**
   * Starts the Google sign-in. The state is signed and bound to this session, and its nonce
   * is also kept in a cookie, so a link made by someone else cannot connect their mailbox here.
   */
  async begin(userId: string, sessionId: string): Promise<{ url: string; verifier: string }> {
    if (!this.gmail.configured) throw new DomainError('NOT_CONFIGURED', 'Gmail is not set up on the server. Set the GOOGLE_* variables first.', 409);
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = await this.jwt.signAsync({ typ: 'gmail-state', sid: sessionId, ch: challenge }, { secret: this.env.JWT_SECRET, subject: userId, expiresIn: 600 });
    return { url: this.gmail.authorizationUrl(state, challenge), verifier };
  }

  async complete(userId: string, sessionId: string, input: { code: string; state: string; verifier: string | undefined }): Promise<void> {
    const rejected = () => new DomainError('OAUTH_REJECTED', 'The Google sign-in could not be verified. Start again.', 400);
    const claims = await this.jwt
      .verifyAsync<{ typ: string; sub: string; sid: string; ch: string }>(input.state, { secret: this.env.JWT_SECRET, algorithms: ['HS256'] })
      .catch(() => { throw rejected(); });
    if (claims.typ !== 'gmail-state' || claims.sub !== userId || claims.sid !== sessionId || !input.verifier) throw rejected();
    if (!safeEqual(createHash('sha256').update(input.verifier).digest('base64url'), claims.ch)) throw rejected();

    const tokens = await this.gmail.exchangeCode(input.code, input.verifier);
    if (!tokens.scopes.includes(GMAIL_SCOPE)) throw new DomainError('SCOPE_MISSING', 'Permission to read Gmail was not given. Start again and tick the Gmail box.');
    const { emailAddress } = await this.gmail.profile(tokens.accessToken);
    const email = emailAddress.toLowerCase();
    const aad = context(userId, email);
    const existing = await this.prisma.emailAccount.findUnique({ where: { userId_emailAddress: { userId, emailAddress: email } } });
    if (!tokens.refreshToken && !existing?.refreshTokenEnc) throw new DomainError('NO_REFRESH_TOKEN', 'Google did not give lasting access. Remove CareerPilot at myaccount.google.com/permissions and connect again.');
    const data = {
      accessTokenEnc: this.crypto.encrypt(tokens.accessToken, aad), accessTokenExpiresAt: tokens.expiresAt, scopes: tokens.scopes, status: 'CONNECTED' as const, lastError: null,
      ...(tokens.refreshToken ? { refreshTokenEnc: this.crypto.encrypt(tokens.refreshToken, aad) } : {}),
    };
    const account = await this.prisma.emailAccount.upsert({ where: { userId_emailAddress: { userId, emailAddress: email } }, create: { userId, emailAddress: email, ...data }, update: data });
    await this.audit.record({ action: 'gmail.connected', userId, entity: 'EmailAccount', entityId: account.id });
    await this.sync(userId, account.id);
  }

  async sync(userId: string, accountId: string) {
    const account = await this.prisma.emailAccount.findFirst({ where: { id: accountId, userId, status: 'CONNECTED' } });
    if (!account) throw notFound('A connected Gmail account');
    return { taskId: (await this.queue.enqueueUnlessOpen(account.id, { userId, type: 'EMAIL_SYNC', payload: { accountId: account.id }, priority: 5 })).id };
  }

  /** Deletes the tokens here even if Google cannot be reached. */
  async disconnect(userId: string, accountId: string): Promise<void> {
    const account = await this.prisma.emailAccount.findFirst({ where: { id: accountId, userId } });
    if (!account) throw notFound('That account');
    if (account.refreshTokenEnc) {
      await this.gmail.revoke(this.crypto.decrypt(account.refreshTokenEnc, context(userId, account.emailAddress))).catch(() => undefined);
    }
    await this.prisma.emailAccount.update({
      where: { id: account.id }, data: { status: 'DISCONNECTED', accessTokenEnc: null, refreshTokenEnc: null, accessTokenExpiresAt: null, historyId: null },
    });
    await this.audit.record({ action: 'gmail.disconnected', userId, entity: 'EmailAccount', entityId: account.id });
  }

  async accessToken(account: EmailAccount): Promise<string> {
    const aad = context(account.userId, account.emailAddress);
    if (account.accessTokenEnc && account.accessTokenExpiresAt && account.accessTokenExpiresAt > new Date()) return this.crypto.decrypt(account.accessTokenEnc, aad);
    if (!account.refreshTokenEnc) throw new GmailAuthError('There is no saved access.');
    const tokens = await this.gmail.refresh(this.crypto.decrypt(account.refreshTokenEnc, aad));
    await this.prisma.emailAccount.update({
      where: { id: account.id },
      data: {
        accessTokenEnc: this.crypto.encrypt(tokens.accessToken, aad), accessTokenExpiresAt: tokens.expiresAt,
        ...(tokens.refreshToken ? { refreshTokenEnc: this.crypto.encrypt(tokens.refreshToken, aad) } : {}),
      },
    });
    return tokens.accessToken;
  }

  async needsReconnect(account: EmailAccount): Promise<void> {
    await this.prisma.emailAccount.update({ where: { id: account.id }, data: { status: 'NEEDS_RECONNECT', lastError: 'Google ended the access. Connect Gmail again.' } });
    await this.notifications.notify(account.userId, { type: 'SYSTEM', title: 'Connect Gmail again', body: `Google ended the access to ${account.emailAddress}.`, link: '/email' });
  }
}
