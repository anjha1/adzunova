import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { closeStorageDb, getStorageMongoDb } from '../../packages/storage-db/src/index.ts';
import { completeUploadSession, createUploadSession } from '../../apps/web/src/lib/storage/upload-service.ts';

test('Production upload bypasses stale COMPLETED dev-public session for same idempotencyKey', async (t) => {
  process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/?replicaSet=rs0';
  process.env.STORAGE_MONGODB_DB_NAME = `adzunova_storage_stale_test_${Date.now()}`;
  process.env.APP_ENV = 'production';
  process.env.R2_ENDPOINT = 'https://66d0b81b2543cf0f1959c5522ca3f66a.r2.cloudflarestorage.com';
  process.env.R2_ACCESS_KEY_ID = 'test_access_key_id';
  process.env.R2_SECRET_ACCESS_KEY = 'test_secret_access_key';
  process.env.R2_PUBLIC_BUCKET_NAME = 'public-assets';
  process.env.R2_PRIVATE_BUCKET_NAME = 'private-vault';
  process.env.R2_QUARANTINE_BUCKET_NAME = 'quarantine-uploads';
  process.env.R2_EXPORTS_BUCKET_NAME = 'exports-tmp';
  process.env.NEXT_PUBLIC_CDN_BASE = 'https://cdn.adzunova.tech';
  process.env.R2_DEV_ENDPOINT = 'https://66d0b81b2543cf0f1959c5522ca3f66a.r2.cloudflarestorage.com';
  process.env.R2_DEV_ACCESS_KEY_ID = 'dev_access_key_id';

  const db = await getStorageMongoDb();
  t.after(async () => {
    await db.dropDatabase().catch(() => {});
    await closeStorageDb();
  });

  const tenantId = 'brand_test_gla';
  const idempKey = 'brand_logo-eb545725fea6623e-22732';
  const staleSessionUuid = crypto.randomUUID().replace(/-/g, '');

  await db.collection('storage_upload_sessions').insertOne({
    sessionUuid: staleSessionUuid,
    idempotencyKey: idempKey,
    tenantId,
    ownerType: 'BRAND',
    ownerId: tenantId,
    purpose: 'brand_logo',
    status: 'COMPLETED',
    mode: 'single',
    partSize: 22732,
    partCount: 1,
    result: {
      sessionId: staleSessionUuid,
      publicUrl: '/api/storage/dev-public?key=public%2Flogo%2Feb%2Feb545725.webp',
      bucket: 'adzunova-dev-public',
      objectKey: 'public/logo/eb/eb545725.webp',
    },
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const res = await createUploadSession({
    actor: {
      userId: tenantId,
      tenantId,
      ownerType: 'BRAND',
      ownerId: tenantId,
      role: 'BRAND',
    },
    purpose: 'brand_logo',
    fileName: 'gla-logo.webp',
    declaredSize: 22732,
    declaredContentType: 'image/webp',
    expectedSha256: 'eb545725fea6623ed15b5bab08dc3167f93f580271bea4cd87f510296239df04',
    idempotencyKey: idempKey,
  });

  // Must NOT return the stale dev-public completed result
  assert.equal(res.completed, undefined);
  assert.ok(res.sessionId && res.sessionId !== staleSessionUuid);
  assert.ok(res.uploadUrl && res.uploadUrl.includes('quarantine-uploads'));

  const newSession = await db.collection('storage_upload_sessions').findOne({ sessionUuid: res.sessionId });
  assert.equal(newSession?.bucket, 'quarantine-uploads');
  assert.equal(newSession?.status, 'INITIATED');

  const oldSession = await db.collection('storage_upload_sessions').findOne({ sessionUuid: staleSessionUuid });
  assert.ok(String(oldSession?.idempotencyKey).includes(':stale:'));

  // Idempotent double-complete on an already COMPLETED session returns identical result
  const completedSessionUuid = crypto.randomUUID().replace(/-/g, '');
  const expectedResult = {
    sessionId: completedSessionUuid,
    assetId: 'asset_idemp_1',
    publicUrl: 'https://cdn.adzunova.tech/public/logo/ab/abcdef.webp',
    bucket: 'public-assets',
    objectKey: 'public/logo/ab/abcdef.webp',
  };
  await db.collection('storage_upload_sessions').insertOne({
    sessionUuid: completedSessionUuid,
    idempotencyKey: `idemp_double_${Date.now()}`,
    tenantId,
    ownerType: 'BRAND',
    ownerId: tenantId,
    purpose: 'brand_logo',
    status: 'COMPLETED',
    mode: 'single',
    partSize: 1024,
    partCount: 1,
    result: expectedResult,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const actor = { userId: tenantId, tenantId, ownerType: 'BRAND', ownerId: tenantId, role: 'BRAND' };
  const firstComplete = await completeUploadSession({ actor, sessionId: completedSessionUuid });
  const secondComplete = await completeUploadSession({ actor, sessionId: completedSessionUuid });
  assert.deepEqual(firstComplete, expectedResult);
  assert.deepEqual(secondComplete, expectedResult);
});
