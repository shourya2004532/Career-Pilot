import type { Readable } from 'node:stream';

export const STORAGE_AREAS = ['resumes', 'generated', 'attachments', 'exports', 'temporary'] as const;
export type StorageArea = (typeof STORAGE_AREAS)[number];

/**
 * Where files live. Callers hold opaque keys and never build paths.
 * Production and development use the same implementation with a different root.
 */
export abstract class StorageService {
  /** Stores a file and returns its key. The name is random; only the extension is kept. */
  abstract put(area: StorageArea, userId: string, extension: string, data: Buffer): Promise<string>;
  abstract get(key: string): Promise<Buffer>;
  abstract stream(key: string): Promise<Readable>;
  abstract exists(key: string): Promise<boolean>;
  abstract delete(key: string): Promise<void>;
  /** Deletes temporary files older than the given age. Returns how many were removed. */
  abstract cleanTemporary(maxAgeMs: number): Promise<number>;
  /** Fails when the root cannot be written. Used by the health check. */
  abstract check(): Promise<void>;
}
