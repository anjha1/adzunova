import { ObjectId } from 'mongodb';
import { getStorageMongoDb } from '@adzunova/storage-db';
import { getStorageAdapterForRole } from '../storage/runtime';

export interface ResolvedBrandLogo {
  pngBytes: Buffer;
  width: number;
  height: number;
  assetRef: string;
}

export interface BrandLogoResolutionResult {
  logo: ResolvedBrandLogo | null;
  fallbackReason: string | null;
}

const MAX_LOGO_BYTES = 5 * 1024 * 1024; // 5 MiB safety cap

/**
 * Resolve the brand's saved logo server-side from authorized storage:
 * `storage_media_assets` (ownerId = booking.brandId, purpose = 'brand_logo', status = 'ACTIVE')
 * -> `storage_asset_versions` (_id = currentVersionId) -> `releasedBucket` + `releasedKey`
 * -> R2 `reader` (fallback `processor`) -> `sharp` PNG normalization.
 *
 * Never fetches arbitrary external URLs, never uses the viewer's session,
 * and never exposes raw R2 URLs.
 */
export async function resolveBrandLogoForPdfWithReason(
  brandId: string
): Promise<BrandLogoResolutionResult> {
  if (!brandId) {
    return { logo: null, fallbackReason: 'missing_brand_id' };
  }

  try {
    const db = await getStorageMongoDb();
    const asset = await db.collection('storage_media_assets').findOne(
      {
        ownerId: brandId,
        purpose: 'brand_logo',
        status: 'ACTIVE',
        deletedAt: null,
      },
      { sort: { createdAt: -1 } }
    );

    if (!asset) {
      return { logo: null, fallbackReason: 'no_active_brand_logo_asset' };
    }

    if (asset.releaseStatus && asset.releaseStatus !== 'RELEASED') {
      return { logo: null, fallbackReason: `asset_not_released:${String(asset.releaseStatus)}` };
    }

    const versionId = asset.currentVersionId;
    if (!versionId) {
      return { logo: null, fallbackReason: 'missing_current_version_id' };
    }

    const versionOid = versionId instanceof ObjectId ? versionId : new ObjectId(String(versionId));
    const versionDoc = await db.collection('storage_asset_versions').findOne({ _id: versionOid });
    if (!versionDoc || !versionDoc.releasedBucket || !versionDoc.releasedKey) {
      return { logo: null, fallbackReason: 'missing_released_object_location' };
    }

    const bucket = String(versionDoc.releasedBucket);
    const objectKey = String(versionDoc.releasedKey);
    const assetRef = String(asset.assetUuid || asset._id || objectKey);

    const adapter = (() => {
      const r = getStorageAdapterForRole('reader');
      if (r.ok) return r;
      return getStorageAdapterForRole('processor');
    })();
    if (!adapter.ok) {
      return { logo: null, fallbackReason: 'storage_adapter_not_configured' };
    }

    // Prevent cross-environment bucket mismatch (dev bucket on production runtime)
    if (bucket.includes('dev') && !adapter.runtime.isDevTarget) {
      return { logo: null, fallbackReason: 'dev_bucket_asset_on_prod' };
    }

    const port = adapter.port as typeof adapter.port & {
      getObject?: (b: string, k: string) => Promise<Buffer>;
    };

    let rawBytes: Buffer;
    if (typeof port.getObject === 'function') {
      rawBytes = await port.getObject(bucket, objectKey);
    } else {
      const presigned = await adapter.port.presignGet(bucket, objectKey, 30);
      const res = await fetch(presigned, { cache: 'no-store' });
      if (!res.ok) {
        return { logo: null, fallbackReason: `storage_fetch_http_${res.status}` };
      }
      const arr = await res.arrayBuffer();
      rawBytes = Buffer.from(arr);
    }

    if (!rawBytes.length || rawBytes.length > MAX_LOGO_BYTES) {
      return { logo: null, fallbackReason: 'invalid_logo_byte_length' };
    }

    // Convert WebP / PNG / JPEG / SVG safely to bounded PNG for pdf-lib
    const sharpMod = await import('sharp');
    const sharp = sharpMod.default;
    const { data, info } = await sharp(rawBytes)
      .rotate()
      .resize(128, 128, { fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });

    if (!data.length || !info.width || !info.height) {
      return { logo: null, fallbackReason: 'sharp_conversion_empty' };
    }

    return {
      logo: {
        pngBytes: data,
        width: info.width,
        height: info.height,
        assetRef,
      },
      fallbackReason: null,
    };
  } catch (err) {
    const code = err instanceof Error ? err.name : 'unknown_error';
    return { logo: null, fallbackReason: `resolver_error:${code}` };
  }
}

export async function resolveBrandLogoForPdf(brandId: string): Promise<ResolvedBrandLogo | null> {
  const res = await resolveBrandLogoForPdfWithReason(brandId);
  return res.logo;
}
