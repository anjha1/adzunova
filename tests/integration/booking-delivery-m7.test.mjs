import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  getPaymentsMongoDb,
  closePaymentsDb,
  createBookingRequest,
  startBookingWork,
  submitDeliverableScript,
  submitDeliverableDraft,
  reviewDeliverableSubmission,
  addDeliverableComment,
  processDeliverableReviewSlaJob,
  recordLiveLinkVerificationResult,
  getBookingDeliveryState,
} from '../../packages/payments-db/src/index.ts';
import { createRequire } from 'node:module';
import path from 'node:path';
const { ObjectId } = createRequire(path.resolve('packages/storage-db/package.json'))('mongodb');
import { getStorageMongoDb } from '../../packages/storage-db/src/index.ts';
import { issueAuthorizedDownloadUrl } from '../../apps/web/src/lib/storage/upload-service.ts';
import { verifyCreatorLiveLink } from '../../apps/web/src/lib/bookings/live-link-verifier.ts';
import { closeSocialMongoClient } from '../../apps/web/src/lib/social/social-repository.ts';

function hasMongoUri() {
  return Boolean(process.env.MONGODB_URI && !process.env.MONGODB_URI.includes('USER:PASSWORD'));
}

test.after(async () => {
  await closePaymentsDb();
  await closeSocialMongoClient();
  if (globalThis.storageMongoClient) {
    await globalThis.storageMongoClient.close();
  }
});

async function seedTestBooking(opts) {
  const created = await createBookingRequest({
    brandId: opts.brandId,
    brandName: 'Test Brand M7',
    creatorId: opts.creatorId,
    creatorName: 'Test Creator M7',
    creatorSlug: 'test-creator-m7',
    itemKind: 'RATE_CARD_ITEM',
    itemKey: 'rc_m7_item',
    rateCardItemId: 'rc_m7_item',
    itemTitle: `M7 Test ${opts.deliverableType}`,
    pricingType: 'FIXED',
    selectedAddons: [],
    quantity: 1,
    deliveryDate: '2026-12-20',
    brief: 'M7 integration test brief for creator delivery and verification.',
    referenceLinks: [],
    assetIds: [],
    quoteSnapshot: {
      configVersion: 'cfg_2026_q4',
      currency: 'INR',
      totalBrandPayable: 11800,
      deliverableType: opts.deliverableType,
      platform: 'YOUTUBE',
      contentFormat: 'SHORT',
      publishOnMyChannel: opts.publishOnMyChannel,
      scriptApprovalRequired: opts.scriptApprovalRequired,
      includedRevisions: opts.includedRevisions,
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
    },
    feeConfigVersion: 'cfg_2026_q4',
    rateCardItemVersion: 1,
  });

  const db = await getPaymentsMongoDb();
  await db.collection('pay_bookings').updateOne(
    { bookingId: created.bookingId },
    { $set: { status: opts.status, isOpen: false } }
  );

  if (opts.holdOrSettlementStatus) {
    await db.collection('pay_payment_attempts').insertOne({
      attemptId: `att_${crypto.randomUUID()}`,
      bookingId: created.bookingId,
      agreementId: `agr_${crypto.randomUUID()}`,
      agreementVersion: 1,
      brandId: opts.brandId,
      creatorId: opts.creatorId,
      idempotencyKey: `idem_${crypto.randomUUID()}`,
      provider: 'RAZORPAY',
      providerOrderId: `order_${crypto.randomUUID().slice(0, 8)}`,
      providerPaymentId: `pay_${crypto.randomUUID().slice(0, 8)}`,
      amountPaise: 1239000,
      currency: 'INR',
      status: 'CAPTURED',
      isActive: true,
      holdOrSettlementStatus: opts.holdOrSettlementStatus,
      receiptNumber: `RCPT-M7-${Date.now()}`,
      expiresAt: new Date(Date.now() + 3600_000),
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  return created.bookingId;
}

test('M7 Funding Gate: PAYMENT_PENDING and CAPTURED_NO_ROUTE cannot unlock delivery', async (t) => {
  if (!hasMongoUri()) {
    t.skip('MONGODB_URI not configured');
    return;
  }

  const brandId = `brand_m7_gate_${Date.now()}`;
  const creatorId = `creator_m7_gate_${Date.now()}`;

  const pendingId = await seedTestBooking({
    brandId,
    creatorId,
    status: 'PAYMENT_PENDING',
    deliverableType: 'DEDICATED_VIDEO',
    publishOnMyChannel: true,
    scriptApprovalRequired: false,
    includedRevisions: 1,
  });

  const capturedNoRouteId = await seedTestBooking({
    brandId,
    creatorId,
    status: 'PAYMENT_PENDING',
    deliverableType: 'DEDICATED_VIDEO',
    publishOnMyChannel: true,
    scriptApprovalRequired: false,
    includedRevisions: 1,
    holdOrSettlementStatus: 'CAPTURED_NO_ROUTE',
  });

  await assert.rejects(
    () => startBookingWork({ bookingId: pendingId, creatorId }),
    (err) => err?.status === 409 && err?.code === 'FUNDING_NOT_SECURED'
  );

  await assert.rejects(
    () => startBookingWork({ bookingId: capturedNoRouteId, creatorId }),
    (err) =>
      err?.status === 409 &&
      err?.code === 'FUNDING_NOT_SECURED' &&
      String(err?.detail || '').includes('Payment received. Funds protection is pending.')
  );

  await assert.rejects(
    () =>
      submitDeliverableDraft({
        bookingId: capturedNoRouteId,
        creatorId,
        assetId: '000000000000000000000001',
        assetVersion: 1,
        fileName: 'draft.mp4',
        contentType: 'video/mp4',
        sizeBytes: 1024,
      }),
    (err) => err?.status === 409 && err?.code === 'FUNDING_NOT_SECURED'
  );
});

test('M7 Delivery Flow: script -> draft v1 -> M5 gate -> revision -> stale review -> draft v2 -> live-link verification', async (t) => {
  if (!hasMongoUri()) {
    t.skip('MONGODB_URI not configured');
    return;
  }

  const brandId = `brand_m7_flow_${Date.now()}`;
  const creatorId = `creator_m7_flow_${Date.now()}`;
  const bookingId = await seedTestBooking({
    brandId,
    creatorId,
    status: 'FUNDS_SECURED',
    deliverableType: 'DEDICATED_VIDEO',
    publishOnMyChannel: true,
    scriptApprovalRequired: true,
    includedRevisions: 1,
    holdOrSettlementStatus: 'ROUTE_HELD',
  });

  // 1. Start work
  const started = await startBookingWork({ bookingId, creatorId });
  assert.equal(started.status, 'IN_PRODUCTION');

  // 2. Draft blocked before script approval
  await assert.rejects(
    () =>
      submitDeliverableDraft({
        bookingId,
        creatorId,
        assetId: '000000000000000000000001',
        assetVersion: 1,
        fileName: 'v1.mp4',
        contentType: 'video/mp4',
        sizeBytes: 1024,
      }),
    (err) => err?.status === 409 && err?.code === 'SCRIPT_APPROVAL_REQUIRED'
  );

  // 3. Submit & approve script
  const scriptRes = await submitDeliverableScript({
    bookingId,
    creatorId,
    scriptText: 'Hook: 3 reasons to try this creator workflow today.',
  });
  assert.equal(scriptRes.bookingStatus, 'SCRIPT_PENDING');

  const scriptApproved = await reviewDeliverableSubmission({
    bookingId,
    brandId,
    submissionId: scriptRes.submission.submissionId,
    expectedVersion: 1,
    decision: 'APPROVED',
  });
  assert.equal(scriptApproved.bookingStatus, 'IN_PRODUCTION');

  // 4. Create quarantined storage asset for Draft v1 and test M5 gate
  const storageDb = await getStorageMongoDb();
  const asset1Id = new ObjectId();
  const ver1Id = new ObjectId();
  const blob1Id = new ObjectId();

  await storageDb.collection('storage_asset_blobs').insertOne({
    _id: blob1Id,
    tenantId: `creator:${creatorId}`,
    bucket: 'adzunova-quarantine-test',
    objectKey: `ingest/shard0/${creatorId}/v1.mp4`,
    sha256Hex: crypto.randomBytes(32).toString('hex'),
    sizeBytes: 2048,
    state: 'ACTIVE',
    createdAt: new Date(),
  });
  await storageDb.collection('storage_asset_versions').insertOne({
    _id: ver1Id,
    assetId: asset1Id,
    versionNumber: 1,
    blobId: blob1Id,
    contentType: 'video/mp4',
    sizeBytes: 2048,
    scanStatus: 'QUARANTINED',
    releaseStatus: 'BLOCKED',
    createdAt: new Date(),
  });
  await storageDb.collection('storage_media_assets').insertOne({
    _id: asset1Id,
    assetUuid: crypto.randomUUID(),
    idempotencyKey: `m7_${crypto.randomUUID()}`,
    tenantId: `creator:${creatorId}`,
    purpose: 'campaign_deliverable_draft',
    originalFileName: 'draft-v1.mp4',
    currentVersionId: ver1Id,
    versionNumber: 1,
    scanStatus: 'QUARANTINED',
    releaseStatus: 'BLOCKED',
    deletedAt: null,
    createdAt: new Date(),
  });
  await storageDb.collection('storage_asset_links').insertOne({
    assetId: asset1Id,
    blobId: blob1Id,
    entityType: 'booking',
    entityId: bookingId,
    fieldRole: 'deliverable_draft',
    ownerType: 'CREATOR',
    ownerId: creatorId,
    tenantId: `creator:${creatorId}`,
    visibility: 'PRIVATE',
    createdAt: new Date(),
  });

  const draft1 = await submitDeliverableDraft({
    bookingId,
    creatorId,
    assetId: asset1Id.toHexString(),
    assetVersion: 1,
    fileName: 'draft-v1.mp4',
    contentType: 'video/mp4',
    sizeBytes: 2048,
  });
  assert.equal(draft1.submission.version, 1);

  // Brand download must fail while QUARANTINED
  await assert.rejects(
    () =>
      issueAuthorizedDownloadUrl({
        actor: {
          userId: brandId,
          tenantId: `brand:${brandId}`,
          ownerType: 'BRAND',
          ownerId: brandId,
        },
        assetId: asset1Id.toHexString(),
        bookingId,
        assetVersion: 1,
        readerOverride: { presignGet: async () => 'https://example.test/signed' },
      }),
    (err) => err?.problem?.code === 'ATTACHMENT_SCAN_PENDING'
  );

  // Mark Draft v1 CLEAN + RELEASED -> download succeeds
  await storageDb.collection('storage_asset_versions').updateOne(
    { _id: ver1Id },
    {
      $set: {
        scanStatus: 'CLEAN',
        releaseStatus: 'RELEASED',
        releasedBucket: 'adzunova-private-test',
        releasedKey: `private/shard0/deliverables/${bookingId}/v1.mp4`,
      },
    }
  );
  await storageDb.collection('storage_media_assets').updateOne(
    { _id: asset1Id },
    { $set: { scanStatus: 'CLEAN', releaseStatus: 'RELEASED' } }
  );

  const dl = await issueAuthorizedDownloadUrl({
    actor: {
      userId: brandId,
      tenantId: `brand:${brandId}`,
      ownerType: 'BRAND',
      ownerId: brandId,
    },
    assetId: asset1Id.toHexString(),
    bookingId,
    assetVersion: 1,
    readerOverride: { presignGet: async (_b, k) => `https://private.r2.test/${k}` },
  });
  assert.equal(dl.downloadUrl.includes('v1.mp4'), true);

  // 5. Request 1 revision + comment
  const rev1 = await reviewDeliverableSubmission({
    bookingId,
    brandId,
    submissionId: draft1.submission.submissionId,
    expectedVersion: 1,
    decision: 'REVISION_REQUESTED',
    reason: 'Please brighten the opening 3 seconds',
    comment: 'Great pacing overall, just adjust opening exposure.',
  });
  assert.equal(rev1.bookingStatus, 'REVISION_REQUESTED');
  assert.equal(rev1.revisionsUsed, 1);

  // Stale / concurrent review on v1 must fail and NOT consume a second revision
  await assert.rejects(
    () =>
      reviewDeliverableSubmission({
        bookingId,
        brandId,
        submissionId: draft1.submission.submissionId,
        expectedVersion: 1,
        decision: 'APPROVED',
      }),
    (err) => err?.status === 409 && err?.code === 'STALE_OR_CONCURRENT_REVIEW'
  );

  // 6. Creator submits Draft v2
  const draft2 = await submitDeliverableDraft({
    bookingId,
    creatorId,
    assetId: asset1Id.toHexString(),
    assetVersion: 2,
    fileName: 'draft-v2.mp4',
    contentType: 'video/mp4',
    sizeBytes: 3072,
  });
  assert.equal(draft2.submission.version, 2);

  // Included revision limit (1) exhausted -> second revision blocked
  await assert.rejects(
    () =>
      reviewDeliverableSubmission({
        bookingId,
        brandId,
        submissionId: draft2.submission.submissionId,
        expectedVersion: 2,
        decision: 'REVISION_REQUESTED',
        reason: 'Another change',
      }),
    (err) => err?.status === 409 && err?.code === 'REVISION_LIMIT_EXCEEDED'
  );

  // Approve Draft v2 -> LIVE_LINK_PENDING
  const approved2 = await reviewDeliverableSubmission({
    bookingId,
    brandId,
    submissionId: draft2.submission.submissionId,
    expectedVersion: 2,
    decision: 'APPROVED',
  });
  assert.equal(approved2.bookingStatus, 'LIVE_LINK_PENDING');

  // 7. Live link: unavailable account -> MANUAL_REVIEW_REQUIRED (stays LIVE_LINK_PENDING)
  const unavail = await verifyCreatorLiveLink({
    creatorId,
    submittedUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.equal(unavail.status, 'MANUAL_REVIEW_REQUIRED');
  const savedUnavail = await recordLiveLinkVerificationResult({
    bookingId,
    creatorId,
    platform: unavail.platform,
    submittedUrl: unavail.submittedUrl,
    extractedMediaId: unavail.extractedMediaId,
    status: unavail.status,
    verificationSource: unavail.verificationSource,
    evidence: unavail.evidence,
  });
  assert.equal(savedUnavail.bookingStatus, 'LIVE_LINK_PENDING');

  // 8. Live link: verified via test YouTube API -> COMPLETED
  const savedVerified = await recordLiveLinkVerificationResult({
    bookingId,
    creatorId,
    platform: 'YOUTUBE',
    submittedUrl: 'https://www.youtube.com/watch?v=testVideo123',
    extractedMediaId: 'testVideo123',
    status: 'VERIFIED',
    verificationSource: 'YOUTUBE_DATA_API',
    evidence: { videoId: 'testVideo123', channelId: 'UC_TEST', privacyStatus: 'public' },
  });
  assert.equal(savedVerified.bookingStatus, 'COMPLETED');

  const finalState = await getBookingDeliveryState(bookingId);
  assert.equal(finalState?.bookingStatus, 'COMPLETED');
  assert.equal(finalState?.submissions.filter((s) => s.kind === 'DRAFT').length, 2);
});

test('M7 Ad Creative & SLA Freeze: brand-use AD_CREATIVE completes on approval; frozen SLA skips auto-approve', async (t) => {
  if (!hasMongoUri()) {
    t.skip('MONGODB_URI not configured');
    return;
  }

  const brandId = `brand_m7_ad_${Date.now()}`;
  const creatorId = `creator_m7_ad_${Date.now()}`;
  const bookingId = await seedTestBooking({
    brandId,
    creatorId,
    status: 'FUNDS_SECURED',
    deliverableType: 'AD_CREATIVE',
    publishOnMyChannel: false,
    scriptApprovalRequired: false,
    includedRevisions: 1,
    holdOrSettlementStatus: 'ROUTE_HELD',
  });

  await startBookingWork({ bookingId, creatorId });
  const draft = await submitDeliverableDraft({
    bookingId,
    creatorId,
    assetId: '000000000000000000000002',
    assetVersion: 1,
    fileName: 'ad-creative.mp4',
    contentType: 'video/mp4',
    sizeBytes: 4096,
  });

  // Freeze booking -> SLA job must NOT auto-approve
  const db = await getPaymentsMongoDb();
  await db
    .collection('pay_bookings')
    .updateOne({ bookingId }, { $set: { isFrozen: true, freezeReason: 'Dispute open' } });

  const frozenResult = await processDeliverableReviewSlaJob({
    bookingId,
    submissionId: draft.submission.submissionId,
    version: 1,
    workerId: 'test-worker',
  });
  assert.equal(frozenResult.outcome, 'SKIPPED_FROZEN');

  // Unfreeze -> SLA job auto-approves AD_CREATIVE directly to COMPLETED
  await db
    .collection('pay_bookings')
    .updateOne({ bookingId }, { $set: { isFrozen: false, freezeReason: null } });

  const slaResult = await processDeliverableReviewSlaJob({
    bookingId,
    submissionId: draft.submission.submissionId,
    version: 1,
    workerId: 'test-worker',
  });
  assert.equal(slaResult.outcome, 'AUTO_APPROVED');
  assert.equal(slaResult.bookingStatus, 'COMPLETED');
});
