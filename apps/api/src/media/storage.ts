import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Env } from '../config/env.js';

export interface ObjectStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

/** Development: files on local disk. Never used in production (env validation enforces S3). */
export class LocalDiskStorage implements ObjectStorage {
  constructor(private readonly root: string) {}
  private file(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Invalid storage key');
    return p;
  }
  async put(key: string, body: Buffer) {
    const p = this.file(key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, body, { mode: 0o600 });
  }
  get(key: string) {
    return readFile(this.file(key));
  }
  async delete(key: string) {
    await rm(this.file(key), { force: true });
  }
}

/** Production: private S3 bucket with SSE. Objects are only ever served through the API (permission + audit). */
export class S3Storage implements ObjectStorage {
  private readonly s3: S3Client;
  constructor(
    private readonly bucket: string,
    opts: { region: string; endpoint?: string },
  ) {
    this.s3 = new S3Client({ region: opts.region, endpoint: opts.endpoint || undefined, forcePathStyle: !!opts.endpoint });
  }
  async put(key: string, body: Buffer, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: 'AES256' }));
  }
  async get(key: string) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async delete(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

export function createStorage(env: Env): ObjectStorage {
  return env.STORAGE_DRIVER === 's3'
    ? new S3Storage(env.S3_BUCKET, { region: env.S3_REGION, endpoint: env.S3_ENDPOINT })
    : new LocalDiskStorage(env.MEDIA_DIR);
}

export const STORAGE = Symbol('STORAGE');
