import { R2S3Adapter } from './port';
import { resolveStorageRuntime, getRoleCredentials } from './runtime';

export interface BucketPreflightStatus {
  bucket: string;
  exists: boolean;
  reachable: boolean;
  errorCode?: string;
}

export interface StoragePreflightResult {
  ok: boolean;
  configured: boolean;
  mode: 'dev' | 'production' | 'unconfigured';
  reason?: string;
  buckets: Record<'public' | 'private' | 'quarantine' | 'exports', BucketPreflightStatus> | null;
}

export async function runStorageBucketPreflight(
  env: Record<string, string | undefined> = process.env
): Promise<StoragePreflightResult> {
  const runtime = resolveStorageRuntime(env);
  if (!runtime.configured || !runtime.endpoint || !runtime.buckets) {
    return {
      ok: false,
      configured: false,
      mode: 'unconfigured',
      reason: runtime.reason || 'Storage not configured',
      buckets: null,
    };
  }

  const creds =
    getRoleCredentials('processor', env, Boolean(runtime.isDevTarget)) ||
    getRoleCredentials('reader', env, Boolean(runtime.isDevTarget)) ||
    getRoleCredentials('admin-lifecycle', env, Boolean(runtime.isDevTarget));

  if (!creds) {
    return {
      ok: false,
      configured: false,
      mode: runtime.isDevTarget ? 'dev' : 'production',
      reason: 'Storage credentials not configured',
      buckets: null,
    };
  }

  const adapter = new R2S3Adapter('processor', runtime.endpoint, creds);
  const tiers = ['public', 'private', 'quarantine', 'exports'] as const;

  const entries = await Promise.all(
    tiers.map(async (tier) => {
      const bucketName = runtime.buckets![tier];
      if (!bucketName) {
        return [
          tier,
          { bucket: '', exists: false, reachable: false, errorCode: 'MISSING_BUCKET_ENV' } as BucketPreflightStatus,
        ] as const;
      }
      const res = await adapter.headBucket(bucketName);
      return [tier, { bucket: bucketName, ...res } as BucketPreflightStatus] as const;
    })
  );

  const buckets = Object.fromEntries(entries) as Record<
    'public' | 'private' | 'quarantine' | 'exports',
    BucketPreflightStatus
  >;
  const ok = tiers.every((t) => buckets[t].exists && buckets[t].reachable);

  if (!ok && (env.APP_ENV === 'production' || env.NODE_ENV === 'production')) {
    console.error('[STORAGE_PREFLIGHT_FAILED]', {
      mode: runtime.isDevTarget ? 'dev' : 'production',
      buckets,
    });
  }

  return {
    ok,
    configured: true,
    mode: runtime.isDevTarget ? 'dev' : 'production',
    buckets,
  };
}

let preflightStarted = false;

export function ensureStoragePreflightLogged(
  env: Record<string, string | undefined> = process.env
): void {
  if (preflightStarted) return;
  if (env.APP_ENV !== 'production' && env.NODE_ENV !== 'production') return;
  if (!env.R2_ENDPOINT || !env.MONGODB_URI) return;
  preflightStarted = true;
  void runStorageBucketPreflight(env).catch((err) => {
    console.error('[STORAGE_PREFLIGHT_FAILED]', {
      error: err instanceof Error ? err.message : 'Preflight exception',
    });
  });
}
