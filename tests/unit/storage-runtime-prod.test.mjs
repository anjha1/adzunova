import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveStorageRuntime } from '../../apps/web/src/lib/storage/runtime.ts';

test('Storage runtime uses production buckets when APP_ENV=production even if R2_DEV_* vars are present', () => {
  const prod = resolveStorageRuntime({
    APP_ENV: 'production',
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb://127.0.0.1:27018/test',
    R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
    R2_PUBLIC_BUCKET_NAME: 'public-assets',
    R2_PRIVATE_BUCKET_NAME: 'private-vault',
    R2_QUARANTINE_BUCKET_NAME: 'quarantine-uploads',
    R2_EXPORTS_BUCKET_NAME: 'exports-tmp',
    NEXT_PUBLIC_CDN_BASE: 'https://cdn.adzunova.tech',
    R2_DEV_ENDPOINT: 'https://dev-acct.r2.cloudflarestorage.com',
    R2_DEV_ACCESS_KEY_ID: 'dev-ak',
  });

  assert.equal(prod.configured, true);
  assert.equal(prod.isDevTarget, false);
  assert.equal(prod.buckets?.public, 'public-assets');
  assert.equal(prod.buckets?.private, 'private-vault');
  assert.equal(prod.cdnBase, 'https://cdn.adzunova.tech');

  const dev = resolveStorageRuntime({
    APP_ENV: 'local',
    NODE_ENV: 'development',
    MONGODB_URI: 'mongodb://127.0.0.1:27018/test',
    R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
    R2_PUBLIC_BUCKET_NAME: 'public-assets',
    R2_DEV_ENDPOINT: 'https://dev-acct.r2.cloudflarestorage.com',
    R2_DEV_ACCESS_KEY_ID: 'dev-ak',
  });

  assert.equal(dev.configured, true);
  assert.equal(dev.isDevTarget, true);
  assert.equal(dev.buckets?.public, 'adzunova-dev-public');
});
