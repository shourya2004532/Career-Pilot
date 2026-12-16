import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { DomainError } from '../common/errors.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import type { User } from '../generated/prisma/client.js';

const ARGON = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

@Injectable()
export class UsersService {
  private dummyHash?: Promise<string>;

  constructor(private readonly prisma: PrismaService) {}

  hashPassword(password: string): Promise<string> {
    return argon2.hash(password, ARGON);
  }

  /** Does the same work when the account does not exist, so timing does not reveal it. */
  async verifyPassword(user: Pick<User, 'passwordHash'> | null, password: string): Promise<boolean> {
    this.dummyHash ??= this.hashPassword('not-a-real-password');
    const ok = await argon2.verify(user?.passwordHash ?? (await this.dummyHash), password);
    return ok && user !== null;
  }

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  }

  async get(userId: string): Promise<{ id: string; email: string; timezone: string; createdAt: Date; passwordChangedAt: Date }> {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, timezone: true, createdAt: true, passwordChangedAt: true },
    });
  }

  updateTimezone(userId: string, timezone: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { timezone },
      select: { id: true, email: true, timezone: true },
    });
  }

  /**
   * Creates the first account. This is the service-level half of the single-user
   * rule; the trigger in the guards migration is the database-level half.
   */
  async createFirstUser(tx: Tx, input: { email: string; passwordHash: string; fullName?: string; budget: number }): Promise<User> {
    if ((await tx.user.count()) > 0) {
      throw new DomainError('ACCOUNT_EXISTS', 'This CareerPilot already has its account.', 403);
    }
    const email = input.email.toLowerCase();
    return tx.user.create({
      data: {
        email,
        passwordHash: input.passwordHash,
        profile: { create: { email, fullName: input.fullName } },
        preference: { create: {} },
        budget: { create: { monthlyLimit: input.budget } },
      },
    });
  }
}
