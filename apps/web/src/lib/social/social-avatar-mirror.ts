import crypto from 'node:crypto';
import { buildPublicCdnUrl } from '@/lib/storage/delivery';
import { buildPublicKey } from '@/lib/storage/keys';
import { getStorageAdapterForRole } from '@/lib/storage/runtime';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Mirrors an external social profile avatar (Instagram/YouTube) into Adzunova's
 * R2 public-assets bucket so expired signed URLs never break creator profiles.
 * Falls back safely to the original URL if storage/CDN is unconfigured or fetch fails.
 */
export async function mirrorSocialAvatarToR2(params: {
  sourceUrl: string | null | undefined;
}): Promise<string | null> {
  const raw = params.sourceUrl?.trim();
  if (!raw) return null;

  const cdnBase = (process.env.NEXT_PUBLIC_CDN_BASE || '').trim().replace(/\/+$/, '');
  if (cdnBase && raw.startsWith(cdnBase)) {
    return raw;
  }
  if (!cdnBase || !cdnBase.startsWith('https://')) {
    return raw;
  }

  const storage = getStorageAdapterForRole('processor');
  if (!storage.ok) {
    return raw;
  }

  try {
    const res = await fetch(raw, {
      signal: AbortSignal.timeout(5000),
      redirect: 'follow',
    });
    if (!res.ok) return raw;

    const ctRaw = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = ALLOWED_CONTENT_TYPES[ctRaw];
    if (!ext) return raw;

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_AVATAR_BYTES) return raw;

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const objectKey = buildPublicKey({
      kind: 'social-avatar',
      sha256,
      ext,
    });

    await storage.port.put(storage.runtime.buckets.public, objectKey, buf, {
      contentType: ctRaw,
      contentLength: buf.length,
      cacheControl: 'public, max-age=31536000, immutable',
    });

    return buildPublicCdnUrl(objectKey, cdnBase);
  } catch {
    return raw;
  }
}
