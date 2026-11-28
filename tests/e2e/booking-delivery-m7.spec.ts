import { test, expect } from '@playwright/test';
import { MongoClient, ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import {
  closePaymentsDb,
  createBookingRequest,
} from '../../packages/payments-db/src/index';

const MONGO_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/?directConnection=true&replicaSet=rs0';
const IDENTITY_URL = process.env.IDENTITY_SERVICE_URL || 'http://127.0.0.1:4101';
const PAYMENTS_DB = process.env.PAYMENTS_MONGODB_DB_NAME || 'adzunova_payments';
const STORAGE_DB = process.env.STORAGE_MONGODB_DB_NAME || 'adzunova_storage';

const RUN_ID = `m7_${Date.now().toString(36)}`;
const CREATOR_EMAIL = `e2e.creator.${RUN_ID}@adzunova.tech`;
const BRAND_EMAIL = `e2e.brand.${RUN_ID}@adzunova.tech`;
const TEST_PASSWORD = `P@ssw0rd!${RUN_ID}`;

let mongoClient: MongoClient;
let creatorId = '';
let brandId = '';
let bookingPubId = '';
let bookingAdId = '';
let bookingPendingId = '';
let assetPubV1Id = '';
let assetPubV2Id = '';
let assetAdId = '';

async function registerUser(
  endpoint: string,
  payload: Record<string, unknown>
): Promise<{ userId: string }> {
  const res = await fetch(`${IDENTITY_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(`Register ${endpoint} failed (${res.status}): ${JSON.stringify(data)}`);
  }
  const user = data.user as Record<string, unknown> | undefined;
  const id = String(user?.id ?? data.userId ?? '');
  if (!id) throw new Error(`Missing userId from ${endpoint}`);
  return { userId: id };
}

async function seedCleanDraftAsset(storageDb: ReturnType<MongoClient['db']>, fileName: string) {
  const assetId = new ObjectId();
  const verId = new ObjectId();
  const blobId = new ObjectId();

  await storageDb.collection('storage_asset_blobs').insertOne({
    _id: blobId,
    tenantId: `creator:${creatorId}`,
    bucket: 'adzunova-private-test',
    objectKey: `private/shard0/deliverables/e2e/${fileName}`,
    sha256Hex: crypto.randomBytes(32).toString('hex'),
    sizeBytes: 1024,
    state: 'ACTIVE',
    createdAt: new Date(),
  });
  await storageDb.collection('storage_asset_versions').insertOne({
    _id: verId,
    assetId,
    versionNumber: 1,
    blobId,
    contentType: 'video/mp4',
    sizeBytes: 1024,
    scanStatus: 'CLEAN',
    releaseStatus: 'RELEASED',
    releasedBucket: 'adzunova-private-test',
    releasedKey: `private/shard0/deliverables/e2e/${fileName}`,
    createdAt: new Date(),
  });
  await storageDb.collection('storage_media_assets').insertOne({
    _id: assetId,
    assetUuid: crypto.randomUUID(),
    idempotencyKey: `m7_e2e_${crypto.randomUUID()}`,
    tenantId: `creator:${creatorId}`,
    purpose: 'campaign_deliverable_draft',
    originalFileName: fileName,
    currentVersionId: verId,
    versionNumber: 1,
    scanStatus: 'CLEAN',
    releaseStatus: 'RELEASED',
    deletedAt: null,
    createdAt: new Date(),
  });

  return assetId.toHexString();
}

test.describe('M7 Delivery, Review, Revisions & Live-Link Verification E2E', () => {
  test.beforeAll(async () => {
    mongoClient = new MongoClient(MONGO_URI);
    await mongoClient.connect();

    const cReg = await registerUser('/api/v1/auth/register/creator', {
      fullName: 'E2E M7 Creator',
      email: CREATOR_EMAIL,
      password: TEST_PASSWORD,
      country: 'IN',
      category: 'Tech',
    });
    creatorId = cReg.userId;

    const bReg = await registerUser('/api/v1/auth/register/brand', {
      fullName: 'E2E M7 Brand',
      workEmail: BRAND_EMAIL,
      password: TEST_PASSWORD,
      companyName: 'Acme M7 Corp',
      website: 'https://adzunova.tech',
      industry: 'Technology',
      country: 'IN',
      businessType: 'Brand',
    });
    brandId = bReg.userId;

    const idDb = mongoClient.db('adzunova_identity');
    await idDb.collection('users').updateMany(
      { _id: { $in: [new ObjectId(creatorId), new ObjectId(brandId)] } },
      { $set: { emailVerified: true } }
    );
    await idDb.collection('brandprofiles').updateOne(
      { userId: new ObjectId(brandId) },
      { $set: { verificationStatus: 'VERIFIED' } }
    );

    const payDb = mongoClient.db(PAYMENTS_DB);
    const storageDb = mongoClient.db(STORAGE_DB);

    assetPubV1Id = await seedCleanDraftAsset(storageDb, 'e2e-pub-v1.mp4');
    assetPubV2Id = await seedCleanDraftAsset(storageDb, 'e2e-pub-v2.mp4');
    assetAdId = await seedCleanDraftAsset(storageDb, 'e2e-ad-creative.mp4');

    const baseQuote = {
      configVersion: 'cfg_2026_q4',
      currency: 'INR',
      totalBrandPayable: 12390,
      platform: 'YOUTUBE',
      contentFormat: 'SHORT',
      scriptApprovalRequired: false,
      includedRevisions: 1,
      deliveryDays: 7,
      exactPaise: {
        basePricePaise: '1000000',
        addonsTotalPaise: '0',
        deliverableTotalPaise: '1000000',
        brandFeePaise: '50000',
        taxableValuePaise: '1050000',
        gstPaise: '189000',
        brandTotalPayablePaise: '1239000',
        creatorFeePaise: '50000',
        tdsPaise: '0',
        creatorNetPayoutPaise: '950000',
      },
    };

    const pub = await createBookingRequest({
      brandId,
      brandName: 'Acme M7 Corp',
      creatorId,
      creatorName: 'E2E M7 Creator',
      creatorSlug: 'e2e-m7-creator',
      itemKind: 'RATE_CARD_ITEM',
      itemKey: 'rc_pub',
      rateCardItemId: 'rc_pub',
      itemTitle: 'M7 YouTube Short (Creator Published)',
      pricingType: 'FIXED',
      selectedAddons: [],
      quantity: 1,
      deliveryDate: '2026-12-22',
      brief: 'E2E test brief for creator-published YouTube Short deliverable.',
      referenceLinks: [],
      assetIds: [],
      quoteSnapshot: {
        ...baseQuote,
        deliverableType: 'DEDICATED_VIDEO',
        publishOnMyChannel: true,
      },
      feeConfigVersion: 'cfg_2026_q4',
      rateCardItemVersion: 1,
    });
    bookingPubId = pub.bookingId;

    const ad = await createBookingRequest({
      brandId,
      brandName: 'Acme M7 Corp',
      creatorId,
      creatorName: 'E2E M7 Creator',
      creatorSlug: 'e2e-m7-creator',
      itemKind: 'RATE_CARD_ITEM',
      itemKey: 'rc_ad',
      rateCardItemId: 'rc_ad',
      itemTitle: 'M7 Brand-Use Ad Creative',
      pricingType: 'FIXED',
      selectedAddons: [],
      quantity: 1,
      deliveryDate: '2026-12-23',
      brief: 'E2E test brief for brand-use Ad Creative deliverable.',
      referenceLinks: [],
      assetIds: [],
      quoteSnapshot: {
        ...baseQuote,
        deliverableType: 'AD_CREATIVE',
        publishOnMyChannel: false,
      },
      feeConfigVersion: 'cfg_2026_q4',
      rateCardItemVersion: 1,
    });
    bookingAdId = ad.bookingId;

    const pending = await createBookingRequest({
      brandId,
      brandName: 'Acme M7 Corp',
      creatorId,
      creatorName: 'E2E M7 Creator',
      creatorSlug: 'e2e-m7-creator',
      itemKind: 'RATE_CARD_ITEM',
      itemKey: 'rc_pending',
      rateCardItemId: 'rc_pending',
      itemTitle: 'M7 Pending Funding Gate',
      pricingType: 'FIXED',
      selectedAddons: [],
      quantity: 1,
      deliveryDate: '2026-12-24',
      brief: 'E2E test brief for funding gate lock.',
      referenceLinks: [],
      assetIds: [],
      quoteSnapshot: {
        ...baseQuote,
        deliverableType: 'DEDICATED_VIDEO',
        publishOnMyChannel: true,
      },
      feeConfigVersion: 'cfg_2026_q4',
      rateCardItemVersion: 1,
    });
    bookingPendingId = pending.bookingId;

    await payDb.collection('pay_bookings').updateMany(
      { bookingId: { $in: [bookingPubId, bookingAdId] } },
      { $set: { status: 'FUNDS_SECURED', isOpen: false } }
    );
    await payDb.collection('pay_bookings').updateOne(
      { bookingId: bookingPendingId },
      { $set: { status: 'PAYMENT_PENDING', isOpen: false } }
    );
  });

  test.afterAll(async () => {
    if (mongoClient) {
      const payDb = mongoClient.db(PAYMENTS_DB);
      const storageDb = mongoClient.db(STORAGE_DB);
      const idDb = mongoClient.db('adzunova_identity');
      const ids = [bookingPubId, bookingAdId, bookingPendingId].filter(Boolean);
      if (ids.length > 0) {
        await payDb.collection('pay_bookings').deleteMany({ bookingId: { $in: ids } });
        await payDb.collection('pay_booking_events').deleteMany({ bookingId: { $in: ids } });
        await payDb.collection('pay_deliverable_submissions').deleteMany({ bookingId: { $in: ids } });
        await payDb.collection('pay_deliverable_comments').deleteMany({ bookingId: { $in: ids } });
        await payDb.collection('pay_live_link_verifications').deleteMany({ bookingId: { $in: ids } });
        await payDb.collection('pay_notifications').deleteMany({ bookingId: { $in: ids } });
      }
      const assetOids = [assetPubV1Id, assetPubV2Id, assetAdId]
        .filter((x) => ObjectId.isValid(x))
        .map((x) => new ObjectId(x));
      if (assetOids.length > 0) {
        await storageDb.collection('storage_media_assets').deleteMany({ _id: { $in: assetOids } });
        await storageDb.collection('storage_asset_versions').deleteMany({ assetId: { $in: assetOids } });
        await storageDb.collection('storage_asset_links').deleteMany({ assetId: { $in: assetOids } });
      }
      if (creatorId && brandId) {
        await idDb.collection('users').deleteMany({
          _id: { $in: [new ObjectId(creatorId), new ObjectId(brandId)] },
        });
      }
      await mongoClient.close();
    }
    await closePaymentsDb();
  });

  test('funded booking -> draft -> revision -> approval -> live-link manual review, plus AD_CREATIVE completion', async ({
    browser,
  }) => {
    const creatorCtx = await browser.newContext();
    const creatorPage = await creatorCtx.newPage();

    // 1. Creator signs in and opens /creator/offers
    await creatorPage.goto('/login');
    await creatorPage.fill('input[type="email"]', CREATOR_EMAIL);
    await creatorPage.fill('input[type="password"]', TEST_PASSWORD);
    await creatorPage.click('button[type="submit"]');
    await creatorPage.waitForURL(/\/creator/);

    await creatorPage.goto('/creator/offers');
    await expect(creatorPage.getByTestId('delivery-funding-locked')).toBeVisible();

    // Start work on both funded bookings via UI buttons
    const startButtons = creatorPage.getByRole('button', { name: 'Start Work' });
    await expect(startButtons).toHaveCount(2);
    await startButtons.first().click();
    await expect(creatorPage.getByRole('button', { name: 'Start Work' })).toHaveCount(1);
    await creatorPage.getByRole('button', { name: 'Start Work' }).click();
    await expect(creatorPage.getByRole('button', { name: 'Start Work' })).toHaveCount(0);

    // Submit Draft v1 for published deal and Draft v1 for AD_CREATIVE via creator session API
    const draft1Res = await creatorPage.request.post(
      `/api/bookings/${bookingPubId}/delivery/draft`,
      { data: { assetId: assetPubV1Id, notes: 'Initial cut v1' } }
    );
    expect(draft1Res.ok()).toBeTruthy();

    const adDraftRes = await creatorPage.request.post(
      `/api/bookings/${bookingAdId}/delivery/draft`,
      { data: { assetId: assetAdId, notes: 'Brand-use Ad Creative v1' } }
    );
    expect(adDraftRes.ok()).toBeTruthy();

    // 2. Brand signs in and reviews drafts on /brand/offers
    const brandCtx = await browser.newContext();
    const brandPage = await brandCtx.newPage();
    await brandPage.goto('/login');
    await brandPage.fill('input[type="email"]', BRAND_EMAIL);
    await brandPage.fill('input[type="password"]', TEST_PASSWORD);
    await brandPage.click('button[type="submit"]');
    await brandPage.waitForURL(/\/brand/);

    await brandPage.goto('/brand/offers');
    await expect(brandPage.getByText('Draft v1 · SUBMITTED').first()).toBeVisible();

    // Request revision on creator-published Draft v1
    const reasonInputs = brandPage.getByPlaceholder('Revision reason...');
    await reasonInputs.first().fill('Add brand logo in first 5 seconds');
    await brandPage.getByRole('button', { name: 'Request Revision' }).first().click();
    await expect(brandPage.getByText('Draft v1 · REVISION_REQUESTED')).toBeVisible();

    // Approve AD_CREATIVE Draft v1 -> completes without live link!
    await brandPage.getByRole('button', { name: 'Approve Draft v1' }).click();
    await expect(brandPage.getByText('COMPLETED').first()).toBeVisible();

    // 3. Creator submits Draft v2 for published deal
    const draft2Res = await creatorPage.request.post(
      `/api/bookings/${bookingPubId}/delivery/draft`,
      { data: { assetId: assetPubV2Id, notes: 'Logo added v2' } }
    );
    expect(draft2Res.ok()).toBeTruthy();

    await brandPage.reload();
    await expect(brandPage.getByText('Draft v2 · SUBMITTED')).toBeVisible();
    // Revisions exhausted (1/1) -> Request Revision hidden and honest message shown
    await expect(brandPage.getByText('Included revisions exhausted (1/1).')).toBeVisible();

    // Brand approves Draft v2 -> LIVE_LINK_PENDING
    await brandPage.getByRole('button', { name: 'Approve Draft v2' }).click();
    await expect(brandPage.getByText('LIVE_LINK_PENDING')).toBeVisible();

    // 4. Creator submits live link (no connected YouTube account -> Manual review required)
    await creatorPage.reload();
    await creatorPage
      .getByPlaceholder('https://www.youtube.com/watch?v=... or https://www.instagram.com/reel/...')
      .fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    await creatorPage.getByRole('button', { name: 'Verify & Complete' }).click();
    await expect(creatorPage.getByText('Manual review required')).toBeVisible();

    await creatorCtx.close();
    await brandCtx.close();
  });
});
