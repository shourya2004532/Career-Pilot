import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ENV, type Env } from '../common/env.js';
import { DomainError } from '../common/errors.js';
import { htmlToText } from '../common/text.js';

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

export interface TokenSet { accessToken: string; refreshToken: string | null; expiresAt: Date; scopes: string[] }

export interface GmailMessage {
  id: string; threadId: string; subject: string; fromName: string | null; fromAddress: string; receivedAt: Date; snippet: string;
  /** True when Gmail's own check says the sender's domain is genuine. */
  authenticated: boolean;
  text: string;
  calendar: string | null;
}

/** The user withdrew access or the token expired for good. Only connecting again helps. */
export class GmailAuthError extends Error {}
/** Google no longer keeps the history since the last sync. */
export class HistoryExpiredError extends Error {}

const tokenSchema = z.object({ access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.number(), scope: z.string().default('') });
const listSchema = z.object({ messages: z.array(z.object({ id: z.string() })).default([]), nextPageToken: z.string().optional() });
const historySchema = z.object({
  history: z.array(z.object({ messagesAdded: z.array(z.object({ message: z.object({ id: z.string(), labelIds: z.array(z.string()).default([]) }) })).default([]) })).default([]),
  historyId: z.string(), nextPageToken: z.string().optional(),
});
interface Part { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] }
const messageSchema = z.object({ id: z.string(), threadId: z.string(), snippet: z.string().default(''), internalDate: z.string(), payload: z.custom<Part>((v) => typeof v === 'object' && v !== null) });

/** The few Gmail and OAuth calls CareerPilot needs. All of them read; none can change the mailbox. */
@Injectable()
export class GmailClient {
  constructor(@Inject(ENV) private readonly env: Env) {}

  get configured(): boolean {
    return Boolean(this.env.GOOGLE_CLIENT_ID);
  }

  /** The base can be replaced only when NODE_ENV=test; env.ts refuses it anywhere else. */
  private url(base: 'https://gmail.googleapis.com' | 'https://oauth2.googleapis.com', path: string): string {
    return `${this.env.GOOGLE_API_BASE_URL || base}${path}`;
  }

  authorizationUrl(state: string, codeChallenge: string): string {
    const q = new URLSearchParams({
      client_id: this.env.GOOGLE_CLIENT_ID, redirect_uri: this.env.GOOGLE_REDIRECT_URI, response_type: 'code', scope: GMAIL_SCOPE,
      access_type: 'offline', prompt: 'consent', state, code_challenge: codeChallenge, code_challenge_method: 'S256',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
  }

  exchangeCode(code: string, codeVerifier: string): Promise<TokenSet> {
    return this.token({ grant_type: 'authorization_code', code, code_verifier: codeVerifier, redirect_uri: this.env.GOOGLE_REDIRECT_URI });
  }

  refresh(refreshToken: string): Promise<TokenSet> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  async revoke(token: string): Promise<void> {
    await fetch(this.url('https://oauth2.googleapis.com', '/revoke'), {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(15_000),
    });
  }

  private async token(params: Record<string, string>): Promise<TokenSet> {
    const res = await fetch(this.url('https://oauth2.googleapis.com', '/token'), {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20_000),
      body: new URLSearchParams({ client_id: this.env.GOOGLE_CLIENT_ID, client_secret: this.env.GOOGLE_CLIENT_SECRET, ...params }),
    });
    if (!res.ok) {
      const error = (await res.json().catch(() => null)) as { error?: string } | null;
      if (error?.error === 'invalid_grant') throw new GmailAuthError('Google no longer accepts the saved access.');
      throw new DomainError('GOOGLE_FAILED', `Google refused the sign-in request (${error?.error ?? `HTTP ${res.status}`}).`, 502);
    }
    const t = tokenSchema.parse(await res.json());
    return { accessToken: t.access_token, refreshToken: t.refresh_token ?? null, expiresAt: new Date(Date.now() + (t.expires_in - 60) * 1000), scopes: t.scope.split(' ').filter(Boolean) };
  }

  private async api<T extends z.ZodType>(accessToken: string, path: string, schema: T, signal?: AbortSignal): Promise<z.infer<T>> {
    for (let attempt = 0; ; attempt += 1) {
      const res = await fetch(this.url('https://gmail.googleapis.com', `/gmail/v1/users/me${path}`), {
        headers: { authorization: `Bearer ${accessToken}` }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      });
      if (res.ok) return schema.parse(await res.json());
      await res.body?.cancel();
      if (res.status === 401) throw new GmailAuthError('Google rejected the access token.');
      if (res.status === 404 && path.startsWith('/history')) throw new HistoryExpiredError();
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await new Promise((r) => setTimeout(r, (this.env.NODE_ENV === 'test' ? 5 : 1000) * 2 ** attempt));
        continue;
      }
      throw new DomainError('GMAIL_FAILED', `Gmail answered with HTTP ${res.status}.`, 502);
    }
  }

  profile(token: string) {
    return this.api(token, '/profile', z.object({ emailAddress: z.string(), historyId: z.string() }));
  }

  async search(token: string, query: string, max: number, signal?: AbortSignal): Promise<string[]> {
    const ids: string[] = [];
    let page: string | undefined;
    do {
      const q = new URLSearchParams({ q: query, maxResults: String(Math.min(100, max - ids.length)), ...(page ? { pageToken: page } : {}) });
      const r = await this.api(token, `/messages?${q.toString()}`, listSchema, signal);
      ids.push(...r.messages.map((m) => m.id));
      page = r.nextPageToken;
    } while (page && ids.length < max);
    return ids;
  }

  async since(token: string, historyId: string, signal?: AbortSignal): Promise<{ ids: string[]; historyId: string }> {
    const ids = new Set<string>();
    let latest: string;
    let page: string | undefined;
    do {
      const q = new URLSearchParams({ startHistoryId: historyId, historyTypes: 'messageAdded', maxResults: '500', ...(page ? { pageToken: page } : {}) });
      const r = await this.api(token, `/history?${q.toString()}`, historySchema, signal);
      for (const h of r.history) {
        for (const { message } of h.messagesAdded) {
          if (!message.labelIds.some((l) => ['SENT', 'DRAFT', 'SPAM', 'TRASH', 'CHAT'].includes(l))) ids.add(message.id);
        }
      }
      latest = r.historyId;
      page = r.nextPageToken;
    } while (page);
    return { ids: [...ids], historyId: latest };
  }

  /** Headers only. Used to decide whether a message is worth reading. */
  headers(token: string, id: string, signal?: AbortSignal): Promise<GmailMessage | null> {
    return this.message(token, `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Authentication-Results`, signal);
  }

  full(token: string, id: string, signal?: AbortSignal): Promise<GmailMessage | null> {
    return this.message(token, `/messages/${encodeURIComponent(id)}?format=full`, signal);
  }

  private async message(token: string, path: string, signal?: AbortSignal): Promise<GmailMessage | null> {
    let m: z.infer<typeof messageSchema>;
    try {
      m = await this.api(token, path, messageSchema, signal);
    } catch (e) {
      // Deleted between listing and reading.
      if (e instanceof DomainError && e.message.includes('404')) return null;
      throw e;
    }
    const header = (name: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';
    const rawFrom = header('from').trim();
    const named = /^(.*)<([^<>\s]+@[^<>\s]+)>$/.exec(rawFrom);
    // Gmail writes this header itself and puts it first.
    const auth = header('authentication-results');
    return {
      id: m.id, threadId: m.threadId, subject: header('subject').slice(0, 500), fromName: named?.[1]?.replace(/"/g, '').trim() || null, fromAddress: (named?.[2] ?? rawFrom).toLowerCase().slice(0, 254),
      receivedAt: new Date(Number(m.internalDate)), snippet: htmlToText(m.snippet).slice(0, 200), authenticated: /^\s*mx\.google\.com/i.test(auth) && /\b(dmarc|dkim)=pass\b/i.test(auth),
      text: bodyText(m.payload).slice(0, 20_000), calendar: findPart(m.payload, 'text/calendar'),
    };
  }
}

const decode = (data: string | undefined): string => (data ? Buffer.from(data, 'base64url').toString('utf8') : '');

function findPart(part: Part, mimeType: string): string | null {
  if (part.mimeType?.toLowerCase().startsWith(mimeType) && part.body?.data) return decode(part.body.data);
  for (const p of part.parts ?? []) {
    const found = findPart(p, mimeType);
    if (found) return found;
  }
  return null;
}

function bodyText(payload: Part): string {
  const plain = findPart(payload, 'text/plain');
  return plain?.trim() ? plain.replace(/\r/g, '') : htmlToText(findPart(payload, 'text/html') ?? '');
}
