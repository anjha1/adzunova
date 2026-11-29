import { getStorageMongoDb } from '@adzunova/storage-db';
import { getStorageAdapterForRole } from '../storage/runtime';

export interface ResolvedBrandLogo {
  pngBytes: Buffer;
  width: number;
  height: number;
  assetRef: string;
}

const MAX_LOGO_BYTES = 5 * 1024 * 1024; // 5 MiB safety cap

/**
 * Resolve the brand's saved logo server-side from authorized storage (`storage_assets` + R2).
 * Never fetches arbitrary external URLs and never exposes raw R2 URLs.
 * Validates type & size and converts to a bounded PNG via `sharp` for pdf-lib embedding.
 * Returns null if no usable logo exists (PDF falls back to initials badge).
 */
export async function resolveBrandLogoForPdf(brandId: string): Promise<ResolvedBrandLogo | null> {
  if (!brandId) return null;

  try {
    const db = await getStorageMongoDb();
    const asset = await db.collection('storage_assets').findOne(
      {
        ownerId: brandId,
        purpose: 'brand_logo',
        status: 'READY',
      },
      { sort: { createdAt: -1 } }
    );

    if (!asset || !asset.bucket || !asset.objectKey) {
      return null;
    }

    const bucket = String(asset.bucket);
    const objectKey = String(asset.objectKey);
    const assetRef = String(asset.assetId || asset._id || objectKey);

    const adapter = (() => {
      const r = getStorageAdapterForRole('reader');
      if (r.ok) return r;
      return getStorageAdapterForRole('processor');
    })();
    if (!adapter.ok) return null;

    const port = adapter.port as typeof adapter.port & {
      getObject?: (b: string, k: string) => Promise<Buffer>;
    };

    let rawBytes: Buffer;
    if (typeof port.getObject === 'function') {
      rawBytes = await port.getObject(bucket, objectKey);
    } else {
      const presigned = await adapter.port.presignGet(bucket, objectKey, 30);
      const res = await fetch(presigned, { cache: 'no-store' });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      rawBytes = Buffer.from(arr);
    }

    if (!rawBytes.length || rawBytes.length > MAX_LOGO_BYTES) {
      return null;
    }

    // Dynamic import sharp (configured in serverExternalPackages)
    const sharpMod = await import('sharp');
    const sharp = sharpMod.default;
    const { data, info } = await sharp(rawBytes)
      .rotate()
      .resize(128, 128, { fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });

    if (!data.length || !info.width || !info.height) return null;

    return {
      pngBytes: data,
      width: info.width,
      height: info.height,
      assetRef,
    };
  } catch {
    // Non-fatal: fall back to initials badge in PDF
    return null;
  }
}
