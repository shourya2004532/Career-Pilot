import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { ENV, type Env, storageRoot } from '../common/env.js';
import { notFound } from '../common/errors.js';
import { STORAGE_AREAS, type StorageArea, StorageService } from './storage.service.js';

const KEY = /^(resumes|generated|attachments|exports|temporary)\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]{1,5}$/;

/** A directory tree: Render's persistent disk in production, ./data in development. */
@Injectable()
export class LocalStorageService extends StorageService implements OnModuleInit {
  private readonly logger = new Logger('Storage');
  private readonly root: string;

  constructor(@Inject(ENV) private readonly env: Env) {
    super();
    this.root = storageRoot(env);
  }

  async onModuleInit(): Promise<void> {
    for (const area of STORAGE_AREAS) await fs.mkdir(path.join(this.root, area), { recursive: true, mode: 0o700 });
    await this.check();
    if (this.env.NODE_ENV === 'production' && !(await this.isOnMountedDisk())) {
      this.logger.error(
        `${this.root} is on the same filesystem as the application. Files will be lost on the next deploy. ` +
          'Attach a persistent disk and set its mount path as UPLOAD_STORAGE_PATH.',
      );
    }
  }

  async put(area: StorageArea, userId: string, extension: string, data: Buffer): Promise<string> {
    const key = `${area}/${userId}/${randomUUID()}.${extension}`;
    const target = this.resolve(key);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    // Written under a temporary name and renamed, so a crash cannot leave half a file under a real key.
    const partial = `${target}.partial`;
    const handle = await fs.open(partial, 'wx', 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(partial, target);
    return key;
  }

  async get(key: string): Promise<Buffer> {
    try {
      return await fs.readFile(this.resolve(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw notFound('The file');
      throw e;
    }
  }

  async stream(key: string): Promise<Readable> {
    if (!(await this.exists(key))) throw notFound('The file');
    return createReadStream(this.resolve(key));
  }

  async exists(key: string): Promise<boolean> {
    return fs.access(this.resolve(key)).then(
      () => true,
      () => false,
    );
  }

  async delete(key: string): Promise<void> {
    await fs.rm(this.resolve(key), { force: true });
  }

  async cleanTemporary(maxAgeMs: number): Promise<number> {
    const base = path.join(this.root, 'temporary');
    let removed = 0;
    for (const entry of await fs.readdir(base, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > maxAgeMs) {
        await fs.rm(file, { force: true });
        removed += 1;
      }
    }
    return removed;
  }

  async check(): Promise<void> {
    const probe = path.join(this.root, 'temporary', `.probe-${randomUUID()}`);
    await fs.writeFile(probe, 'ok', { mode: 0o600 });
    await fs.rm(probe, { force: true });
  }

  private resolve(key: string): string {
    if (!KEY.test(key)) throw notFound('The file');
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw notFound('The file');
    return full;
  }

  private async isOnMountedDisk(): Promise<boolean> {
    const [root, app] = await Promise.all([fs.stat(this.root), fs.stat(process.cwd())]);
    return root.dev !== app.dev;
  }
}
