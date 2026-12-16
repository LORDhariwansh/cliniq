import { requireSupabase, STORAGE_BUCKET } from './supabase';

const FREE_STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GB Supabase Free tier limit
const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per bucket policy

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export interface StorageQuotaStatus {
  usedBytes: number;
  limitBytes: number;
  usedPercent: number;
  nearLimit: boolean;
}

export async function checkStorageQuota(incomingBytes = 0): Promise<StorageQuotaStatus> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_storage_usage_bytes');
  const usedBytes = error ? 0 : Number(data || 0);
  const projected = usedBytes + incomingBytes;
  const usedPercent = Math.round((projected / FREE_STORAGE_LIMIT_BYTES) * 1000) / 10;

  if (projected > FREE_STORAGE_LIMIT_BYTES * 0.98) {
    throw new Error(
      `Storage quota nearly full (${usedPercent}% of 1 GB Supabase Free limit). Please archive or remove old large attachments before uploading.`
    );
  }

  return {
    usedBytes,
    limitBytes: FREE_STORAGE_LIMIT_BYTES,
    usedPercent,
    nearLimit: usedPercent >= 85,
  };
}

export function sanitizeFilename(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
  return clean.slice(-80) || 'document.bin';
}

export async function stripExifAndCreateThumbnail(file: File): Promise<{
  cleanBlob: Blob;
  thumbBlob: Blob;
  fileSize: number;
}> {
  if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
    throw new Error('Only JPEG, PNG, and WebP clinical photographs are permitted.');
  }
  if (file.size > MAX_SINGLE_FILE_BYTES) {
    throw new Error('Clinical image exceeds the 15 MB per-file maximum.');
  }

  const bitmap = await createImageBitmap(file);
  try {
    // Main clinical image: capped cleanly at 2000px longest side to save Free Storage quota while preserving lesion clarity
    const maxDim = 2000;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const mainW = Math.max(1, Math.round(bitmap.width * scale));
    const mainH = Math.max(1, Math.round(bitmap.height * scale));

    const mainCanvas = document.createElement('canvas');
    mainCanvas.width = mainW;
    mainCanvas.height = mainH;
    const mainCtx = mainCanvas.getContext('2d');
    if (!mainCtx) throw new Error('Canvas 2D unavailable for EXIF removal');
    mainCtx.drawImage(bitmap, 0, 0, mainW, mainH);

    const cleanBlob = await new Promise<Blob>((resolve, reject) => {
      mainCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode sanitized clinical image'))),
        'image/jpeg',
        0.92
      );
    });

    // Thumbnail: 320px box preserving aspect ratio
    const thumbScale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
    const tW = Math.max(1, Math.round(bitmap.width * thumbScale));
    const tH = Math.max(1, Math.round(bitmap.height * thumbScale));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = tW;
    thumbCanvas.height = tH;
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) throw new Error('Canvas 2D unavailable for thumbnail generation');
    thumbCtx.drawImage(bitmap, 0, 0, tW, tH);

    const thumbBlob = await new Promise<Blob>((resolve, reject) => {
      thumbCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to generate thumbnail'))),
        'image/jpeg',
        0.82
      );
    });

    return { cleanBlob, thumbBlob, fileSize: cleanBlob.size };
  } finally {
    bitmap.close();
  }
}

export async function uploadPrivateDocument(
  objectPath: string,
  fileOrBlob: Blob,
  contentType: string,
  upsert = false
): Promise<{ storagePath: string; quotaWarning?: string }> {
  const client = requireSupabase();
  if (!ALLOWED_DOC_MIMES.has(contentType)) {
    throw new Error(`Unsupported file type (${contentType}). Only PDF, JPEG, PNG, and WebP are permitted.`);
  }
  if (fileOrBlob.size > MAX_SINGLE_FILE_BYTES) {
    throw new Error('File exceeds the 15 MB upload limit.');
  }

  const quota = await checkStorageQuota(fileOrBlob.size);

  const { error } = await client.storage.from(STORAGE_BUCKET).upload(objectPath, fileOrBlob, {
    contentType,
    upsert,
  });
  if (error) {
    throw new Error(error.message || 'Storage upload failed');
  }

  return {
    storagePath: objectPath,
    quotaWarning: quota.nearLimit
      ? `Notice: Clinic storage is at ${quota.usedPercent}% of the 1 GB Supabase Free quota.`
      : undefined,
  };
}

export async function getSignedDocumentUrl(storagePath: string, expiresInSeconds = 60): Promise<string> {
  const client = requireSupabase();
  const cleanPath = storagePath.replace(/^\/+/, '');
  const { data, error } = await client.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(cleanPath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Unable to generate secure signed link for this private document.');
  }
  return data.signedUrl;
}

export async function openSignedUrlInBrowser(url: string, fallbackFilename = 'cliniq-document.pdf'): Promise<void> {
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.download = fallbackFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}
