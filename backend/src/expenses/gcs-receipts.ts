import { randomUUID } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';

const storage = new Storage();

const MAX_RECEIPT_SIZE = 2 * 1024 * 1024;

function getBucket() {
  const bucketName = process.env.GCS_BUCKET_NAME?.trim();

  if (!bucketName) {
    throw new ServiceUnavailableException(
      'Receipt storage is not configured.',
    );
  }

  return storage.bucket(bucketName);
}

function receiptPrefix(
  businessId: string,
  expenseId: string,
): string {
  return `businesses/${businessId}/expenses/${expenseId}/`;
}

export async function uploadPrivateExpenseReceipt(
  businessId: string,
  expenseId: string,
  bytes: Buffer,
  mime: string,
): Promise<string> {
  const bucket = getBucket();

  const extensions: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
  };

  const extension = extensions[mime];

  if (!extension || !bytes.length ||
      bytes.length > MAX_RECEIPT_SIZE) {
    throw new ServiceUnavailableException(
      'Invalid receipt file.',
    );
  }

  const objectName =
    receiptPrefix(businessId, expenseId) +
    randomUUID() +
    '.' +
    extension;

  try {
    await bucket.file(objectName).save(bytes, {
      resumable: false,
      validation: 'crc32c',
      metadata: {
        contentType: mime,
        cacheControl: 'private, no-store',
      },
      preconditionOpts: {
        ifGenerationMatch: 0,
      },
    });

    return objectName;
  } catch {
    throw new ServiceUnavailableException(
      'Receipt storage is temporarily unavailable. Try again.',
    );
  }
}

export async function downloadPrivateExpenseReceipt(
  businessId: string,
  expenseId: string,
  objectName: string,
): Promise<Buffer> {
  const bucket = getBucket();

  const prefix = receiptPrefix(businessId, expenseId);
  const filename = objectName.slice(prefix.length);

  if (
    !objectName.startsWith(prefix) ||
    !/^[a-f0-9-]{36}\.(pdf|png|jpg|webp)$/.test(filename)
  ) {
    throw new ServiceUnavailableException(
      'The stored receipt identifier is invalid.',
    );
  }

  try {
    const file = bucket.file(objectName);

    const [metadata] = await file.getMetadata();
    const size = Number(metadata.size);

    if (
      !Number.isFinite(size) ||
      size <= 0 ||
      size > MAX_RECEIPT_SIZE
    ) {
      throw new Error('Invalid receipt size');
    }

    const [bytes] = await file.download();

    if (!bytes.length || bytes.length > MAX_RECEIPT_SIZE) {
      throw new Error('Invalid receipt contents');
    }

    return bytes;
  } catch {
    throw new ServiceUnavailableException(
      'Could not retrieve the receipt right now.',
    );
  }
}
/**
 * Removes a stored receipt after its expense has been deleted. Best effort:
 * the expense is already gone, so a storage hiccup must not undo that. Only an
 * object under this exact expense's folder can ever be removed.
 */
export async function deletePrivateExpenseReceipt(
  businessId: string,
  expenseId: string,
  objectName: string,
): Promise<boolean> {
  const prefix = receiptPrefix(businessId, expenseId);
  const filename = objectName.slice(prefix.length);
  if (!objectName.startsWith(prefix) || !/^[a-f0-9-]{36}\.(pdf|png|jpg|webp)$/.test(filename)) return false;
  try {
    await getBucket().file(objectName).delete({ ignoreNotFound: true });
    return true;
  } catch {
    return false;
  }
}
