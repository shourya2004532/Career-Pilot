import { Inject, Injectable } from '@nestjs/common';
import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { ENV, type Env } from './env.js';
import { DomainError } from './errors.js';

/** True for loopback, private, link-local, CGNAT, multicast, reserved and cloud metadata addresses. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().split('%')[0] ?? '';
  if (isIP(ip) === 4) {
    const [a = 0, b = 0, c = 0] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(ip) === 6) {
    const groups = expandV6(ip);
    const [g0 = 0, g1 = 0] = groups;
    const head = groups.slice(0, 5).every((g) => g === 0);
    // IPv4-mapped, IPv4-compatible, loopback and unspecified.
    if (head && (groups[5] === 0xffff || groups[5] === 0)) return isPrivateAddress(v4Tail(groups)) || groups[5] === 0;
    if (g0 === 0x64 && g1 === 0xff9b) return isPrivateAddress(v4Tail(groups)); // NAT64
    if (g0 === 0x2002) return isPrivateAddress(`${g1 >> 8}.${g1 & 255}.${(groups[2] ?? 0) >> 8}.${(groups[2] ?? 0) & 255}`);
    return (g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00 || (g0 === 0x2001 && g1 === 0xdb8);
  }
  return true;
}

function expandV6(ip: string): number[] {
  let s = ip;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) {
    const [a = 0, b = 0, c = 0, d = 0] = v4.slice(1).map(Number);
    s = s.slice(0, v4.index) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
  }
  const [left = '', right] = s.split('::');
  const l = left ? left.split(':') : [];
  const r = right ? right.split(':') : [];
  const fill = right === undefined ? 0 : 8 - l.length - r.length;
  return [...l, ...Array<string>(Math.max(0, fill)).fill('0'), ...r].map((g) => parseInt(g, 16));
}

const v4Tail = (g: number[]) => `${(g[6] ?? 0) >> 8}.${(g[6] ?? 0) & 255}.${(g[7] ?? 0) >> 8}.${(g[7] ?? 0) & 255}`;

export interface SafeResponse {
  status: number;
  url: string;
  headers: Headers;
  text: string;
}

const MAX_REDIRECTS = 4;

/**
 * The only way server code may fetch a URL that came from a user or a feed.
 * The address check runs inside the socket's own DNS lookup, so the address that
 * was checked is the address that is used (no DNS rebinding window).
 */
@Injectable()
export class SafeHttpService {
  private readonly allowPrivate: boolean;
  private readonly agent: Agent;
  private readonly nextSlot = new Map<string, number>();

  constructor(@Inject(ENV) env: Env) {
    this.allowPrivate = env.ALLOW_PRIVATE_NETWORK_TARGETS;
    this.agent = new Agent({
      connect: {
        timeout: 10_000,
        lookup: (hostname, options, callback) => {
          dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
            if (err) return callback(err, '', 4);
            const list = Array.isArray(addresses) ? addresses : [];
            if (!list.length || (!this.allowPrivate && list.some((a) => isPrivateAddress(a.address)))) {
              return callback(new Error('Address is not public'), '', 4);
            }
            if ((options as { all?: boolean }).all) {
              (callback as unknown as (e: null, a: typeof list) => void)(null, list);
            } else {
              callback(null, list[0].address, list[0].family);
            }
          });
        },
      },
    });
  }

  /** Throws when a URL must not be opened. Also used before a browser navigation. */
  assertAllowedUrl(raw: string): URL {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new DomainError('INVALID_URL', 'That is not a valid URL.');
    }
    if (this.allowPrivate) return url;
    if (url.protocol !== 'https:') throw new DomainError('INVALID_URL', 'Only https addresses can be used.');
    if (url.username || url.password) throw new DomainError('INVALID_URL', 'Addresses with credentials cannot be used.');
    if (url.port && url.port !== '443') throw new DomainError('INVALID_URL', 'Only the standard https port can be used.');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) ? isPrivateAddress(host) : !host.includes('.') || /\.(local|internal|localhost)$/i.test(host)) {
      throw new DomainError('INVALID_URL', 'Private network addresses cannot be used.');
    }
    return url;
  }

  /** Resolves a host for the browser's request filter. */
  async resolvesToPublic(hostname: string): Promise<boolean> {
    if (this.allowPrivate) return true;
    const host = hostname.replace(/^\[|\]$/g, '');
    if (isIP(host)) return !isPrivateAddress(host);
    return new Promise((resolve) => {
      dnsLookup(host, { all: true }, (err, addresses) =>
        resolve(!err && addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a.address))),
      );
    });
  }

  async get(
    raw: string,
    opts: { accept?: string; maxBytes?: number; timeoutMs?: number; minIntervalMs?: number; signal?: AbortSignal } = {},
  ): Promise<SafeResponse> {
    const maxBytes = opts.maxBytes ?? 10_000_000;
    const signals = [AbortSignal.timeout(opts.timeoutMs ?? 20_000)];
    if (opts.signal) signals.push(opts.signal);
    const signal = AbortSignal.any(signals);
    let url = this.assertAllowedUrl(raw);

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      await this.waitForSlot(url.hostname, opts.minIntervalMs ?? 1000);
      const res = await undiciFetch(url, {
        dispatcher: this.agent,
        redirect: 'manual',
        signal,
        headers: { accept: opts.accept ?? '*/*', 'user-agent': 'CareerPilot/1.0 (personal job search)' },
      });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        url = this.assertAllowedUrl(new URL(location, url).toString());
        continue;
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (res.body) {
        for await (const chunk of res.body) {
          const bytes = chunk as Uint8Array;
          size += bytes.byteLength;
          if (size > maxBytes) throw new DomainError('RESPONSE_TOO_LARGE', 'The response was larger than allowed.', 502);
          chunks.push(bytes);
        }
      }
      return {
        status: res.status,
        url: url.toString(),
        headers: new Headers([...res.headers.entries()]),
        text: Buffer.concat(chunks).toString('utf8'),
      };
    }
    throw new DomainError('TOO_MANY_REDIRECTS', 'The address redirected too many times.', 502);
  }

  /** Politeness: at most one request per host per interval. */
  private async waitForSlot(host: string, interval: number): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextSlot.get(host) ?? 0);
    this.nextSlot.set(host, at + interval);
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }
}
