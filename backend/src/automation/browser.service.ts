import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import { ENV, type Env } from '../common/env.js';
import { DomainError, errorMessage } from '../common/errors.js';
import { SafeHttpService } from '../common/safe-http.service.js';

export interface BrowserSession {
  page: Page;
  context: BrowserContext;
  close(): Promise<void>;
}

/** Starts one Chromium per run and closes it afterwards. It identifies itself honestly and hides nothing. */
@Injectable()
export class BrowserService {
  private readonly logger = new Logger('Browser');
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly http: SafeHttpService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async open(signal: AbortSignal): Promise<BrowserSession> {
    await this.acquire();
    let browser: Browser | null = null;
    let released = false;
    const close = async () => {
      if (released) return;
      released = true;
      signal.removeEventListener('abort', onAbort);
      await browser?.close().catch(() => undefined);
      this.release();
    };
    const onAbort = () => void close();
    try {
      signal.throwIfAborted();
      browser = await chromium.launch({
        headless: true, executablePath: this.env.CHROMIUM_EXECUTABLE_PATH || undefined,
        // Render's native runtime gives no user namespaces and a small /dev/shm.
        args: ['--disable-dev-shm-usage', '--no-sandbox'],
      }).catch((e: unknown) => {
        this.logger.error(`Chromium did not start: ${errorMessage(e)}`);
        throw new DomainError('BROWSER_UNAVAILABLE', 'The browser could not start on the server. See docs/TROUBLESHOOTING.md.', 503);
      });
      signal.addEventListener('abort', onAbort, { once: true });
      const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block', viewport: { width: 1280, height: 1600 }, locale: 'en-IN' });
      context.setDefaultTimeout(15_000);
      context.setDefaultNavigationTimeout(30_000);
      const verdicts = new Map<string, Promise<boolean>>();
      // Pages could otherwise make the server's browser reach private addresses.
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
        let ok = verdicts.get(url.hostname);
        if (!ok) {
          ok = ['http:', 'https:'].includes(url.protocol) ? this.http.resolvesToPublic(url.hostname) : Promise.resolve(false);
          verdicts.set(url.hostname, ok);
        }
        if (await ok) return route.continue();
        this.logger.warn(`Blocked a request to ${url.hostname}`);
        return route.abort('blockedbyclient');
      });
      return { page: await context.newPage(), context, close };
    } catch (e) {
      await close();
      throw e;
    }
  }

  private async acquire(): Promise<void> {
    if (this.active >= this.env.MAX_BROWSER_CONCURRENCY) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
  }

  private release(): void {
    this.active -= 1;
    this.waiting.shift()?.();
  }
}
