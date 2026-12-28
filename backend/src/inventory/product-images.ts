import { randomUUID } from 'node:crypto';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';

// Product photos live in the same private bucket as expense receipts, under
// businesses/<business>/products/<product>/. They are only ever served through
// the API to signed-in members of that business.

export const MAX_PRODUCT_IMAGE_SIZE = 1024 * 1024;
const extensions: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const mimeOf: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

export interface ProductImageStore {
  save(objectName: string, bytes: Buffer, mime: string): Promise<void>;
  read(objectName: string): Promise<Buffer>;
  remove(objectName: string): Promise<void>;
}

const storage = new Storage();
function bucket() {
  const name = process.env.GCS_BUCKET_NAME?.trim();
  if (!name) throw new ServiceUnavailableException('Photo storage is not configured.');
  return storage.bucket(name);
}
const cloudStore: ProductImageStore = {
  async save(objectName, bytes, mime) {
    await bucket().file(objectName).save(bytes, {
      resumable: false, validation: 'crc32c',
      metadata: { contentType: mime, cacheControl: 'private, no-store' },
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  },
  async read(objectName) {
    const file = bucket().file(objectName);
    const [metadata] = await file.getMetadata();
    const size = Number(metadata.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_PRODUCT_IMAGE_SIZE) throw new Error('Invalid photo size');
    const [bytes] = await file.download();
    return bytes;
  },
  async remove(objectName) { await bucket().file(objectName).delete({ ignoreNotFound: true }); },
};
/**
 * Local development only: with KASSA_LOCAL_PHOTO_DIR set, photos are kept in
 * that folder so the feature can be tried without a cloud bucket. Ignored in
 * production, where photos must go to private cloud storage.
 */
function localStore(directory: string): ProductImageStore {
  const fs = require('node:fs/promises') as typeof import('node:fs/promises');
  const path = require('node:path') as typeof import('node:path');
  const at = (objectName: string) => path.join(directory, objectName.replace(/\//g, '__'));
  return {
    async save(objectName, bytes) { await fs.mkdir(directory, { recursive: true }); await fs.writeFile(at(objectName), bytes, { flag: 'wx' }); },
    async read(objectName) { return fs.readFile(at(objectName)); },
    async remove(objectName) { await fs.rm(at(objectName), { force: true }); },
  };
}
const localDirectory = process.env.NODE_ENV === 'production' ? '' : process.env.KASSA_LOCAL_PHOTO_DIR?.trim() ?? '';
const defaultStore: ProductImageStore = localDirectory ? localStore(localDirectory) : cloudStore;
let store: ProductImageStore = defaultStore;
/** Tests replace cloud storage with an in-memory one. */
export function useProductImageStore(replacement: ProductImageStore | null): void { store = replacement ?? defaultStore; }

const prefix = (businessId: string, productId: string) => 'businesses/' + businessId + '/products/' + productId + '/';
function parts(businessId: string, productId: string, objectName: string): { extension: string } | null {
  const start = prefix(businessId, productId);
  const match = /^[a-f0-9-]{36}\.(png|jpg|webp)$/.exec(objectName.slice(start.length));
  return objectName.startsWith(start) && match ? { extension: match[1] } : null;
}

/** The real type of the file, from its first bytes. The name and the type the uploader claims are not trusted. */
export function sniffImage(bytes: Buffer): string | null {
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.length > 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function saveProductImage(businessId: string, productId: string, bytes: Buffer): Promise<string> {
  if (!bytes?.length || bytes.length > MAX_PRODUCT_IMAGE_SIZE) throw new BadRequestException('Choose a photo of up to 1 MB');
  const mime = sniffImage(bytes);
  if (!mime) throw new BadRequestException('The photo must be a PNG, JPEG or WebP image');
  const objectName = prefix(businessId, productId) + randomUUID() + '.' + extensions[mime];
  try { await store.save(objectName, bytes, mime); }
  catch (error) {
    if (error instanceof ServiceUnavailableException) throw error;
    throw new ServiceUnavailableException('Photo storage is temporarily unavailable. Try again.');
  }
  return objectName;
}

export async function readProductImage(businessId: string, productId: string, objectName: string): Promise<{ bytes: Buffer; mime: string }> {
  const valid = parts(businessId, productId, objectName);
  if (!valid) throw new ServiceUnavailableException('The stored photo reference is invalid.');
  try {
    const bytes = await store.read(objectName);
    if (!bytes.length || bytes.length > MAX_PRODUCT_IMAGE_SIZE) throw new Error('Invalid photo contents');
    return { bytes, mime: mimeOf[valid.extension] };
  } catch (error) {
    if (error instanceof ServiceUnavailableException) throw error;
    throw new ServiceUnavailableException('Could not load the photo right now.');
  }
}

/** Best effort: only a file under this exact product's folder can be removed, and a storage hiccup is not an error. */
export async function removeProductImage(businessId: string, productId: string, objectName: string): Promise<void> {
  if (!parts(businessId, productId, objectName)) return;
  try { await store.remove(objectName); } catch { /* The product no longer points at it; leaving the file is harmless. */ }
}
