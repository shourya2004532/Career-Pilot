import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../generated/prisma/client.js';
import { DomainError } from './errors.js';

/** One error shape for every endpoint: { code, message, fields? }. Internals are logged, not returned. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');

  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    const { status, body } = this.describe(error);
    if (status >= 500) {
      this.logger.error(`${req.method} ${req.path} failed: ${error instanceof Error ? error.stack : String(error)}`);
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(status).json(body);
  }

  private describe(error: unknown): { status: number; body: Record<string, unknown> } {
    if (error instanceof DomainError) {
      return { status: error.status, body: { code: error.code, message: error.message, ...error.details } };
    }
    if (error instanceof HttpException) {
      const response = error.getResponse();
      const status = error.getStatus();
      if (typeof response === 'object' && 'code' in response) return { status, body: { ...response } };
      return { status, body: { code: HTTP_CODES[status] ?? 'ERROR', message: error.message } };
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') return { status: 409, body: { code: 'CONFLICT', message: 'That already exists.' } };
      if (error.code === 'P2025') return { status: 404, body: { code: 'NOT_FOUND', message: 'Not found.' } };
      if (error.code === 'P2023' || error.code === 'P2007') {
        return { status: 400, body: { code: 'BAD_REQUEST', message: 'The identifier is not valid.' } };
      }
    }
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return { status, body: { code: HTTP_CODES[status] ?? 'BAD_REQUEST', message: 'The request could not be read.' } };
    }
    return { status: 500, body: { code: 'INTERNAL_ERROR', message: 'Something failed on the server. The details are in the server log.' } };
  }
}

const HTTP_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'TOO_LARGE',
  429: 'RATE_LIMITED',
};
