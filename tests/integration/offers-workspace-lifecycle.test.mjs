import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Enforce isolated test database before importing payments-db
process.env.PAYMENTS_MONGODB_DB_NAME = 'adzunova_payments_test';

import {
  acceptBooking,
  attachProviderOrderToAttempt,
  beginAgreementGeneration,
  beginOrReusePaymentAttempt,
  closePaymentsDb,
  createBookingRequest,
  enrichBookingsWithWorkspaceContext,
  finalizeAgreementPdf,
  getAgreementByBookingAndVersion,
  getBookingPaymentSummary,
  getPaymentsMongoDb,
  getPaymentsMongoDbName,
  processVerifiedPaymentWebhook,
  recordVerifiedAgreementSignature,
} from '../../packages/payments-db/src/index';

function assertIsolatedTestDb() {
  const dbName = getPaymentsMongoDbName();
  if (!dbName || dbName === 'adzunova_payments' || !dbName.includes('test')) {
    throw new Error(`Refusing to run destructive test against non-test DB: ${dbName}`);
  }
}

test('Offers Workspace Lifecycle (Isolated Test DB): Agreement access, ₹1,900 net payout, and cross-workspace denial', async (t) => {
  assertIsolatedTestDb();
  const db = await getPaymentsMongoDb();

  const BRAND_ID = `brand_ws_${Date.now()}`;
  const CREATOR_ID = `creator_ws_${Date.now()}`;
  const OUTSIDER_ID = `outsider_ws_${Date.now()}`;

  t.after(async () => {
    assertIsolatedTestDb();
    await db.collection('pay_bookings').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_payment_attempts').deleteMany({ brandId: BRAND_ID });
    await closePaymentsDb();
  });

  const booking = await createBookingRequest({
    brandId: BRAND_ID,
    brandName: 'Workspace Brand',
    creatorId: CREATOR_ID,
    creatorName: 'Workspace Creator',
    itemKind: 'RATE_CARD_ITEM',
    itemKey: `rc_ws_${Date.now()}`,
    itemTitle: 'Instagram Sponsored Reel',
    pricingType: 'NEGOTIABLE',
    selectedAddons: [],
    quantity: 1,
    deliveryDate: '2026-12-31',
    brief: 'Isolated lifecycle test',
    referenceLinks: [],
    assetIds: [],
    quoteSnapshot: {
      breakdown: {
        basePrice: 2000,
        addonsTotal: 0,
        brandFeeAmount: 100,
        gstAmount: 378,
        totalBrandPayable: 2478,
        creatorFeeAmount: 100,
        creatorNetPayout: 1900,
      },
    },
    feeConfigVersion: 'cfg_2026_q4',
    rateCardItemVersion: 1,
  });

  await acceptBooking({ bookingId: booking.bookingId, creatorId: CREATOR_ID });
  const begun = await beginAgreementGeneration({
    bookingId: booking.bookingId,
    actorId: BRAND_ID,
    actorRole: 'BRAND',
    templateVersion: 'tpl_v4_2026_11',
    termsSnapshot: { bookingId: booking.bookingId, issuanceMode: 'FIRST_PARTY_TYPED' },
  });
  const sha = crypto.createHash('sha256').update(`ws-${booking.bookingId}`).digest('hex');
  await finalizeAgreementPdf({
    agreementId: begun.agreement.agreementId,
    bookingId: booking.bookingId,
    pdfBucket: 'private-vault',
    pdfObjectKey: `private/ws/${begun.agreement.agreementId}.pdf`,
    pdfSha256: sha,
    pdfSizeBytes: 512,
    provider: 'ADZUNOVA_FIRST_PARTY',
    actorId: BRAND_ID,
    actorRole: 'BRAND',
  });
  await recordVerifiedAgreementSignature({
    agreementId: begun.agreement.agreementId,
    bookingId: booking.bookingId,
    version: 1,
    pdfSha256: sha,
    signerRole: 'BRAND',
    signerId: BRAND_ID,
    callbackId: `ws_b_${booking.bookingId}`,
    provider: 'ADZUNOVA_FIRST_PARTY',
    evidence: { ok: true },
    signedPdf: {
      bucket: 'private-vault',
      objectKey: `private/ws/${begun.agreement.agreementId}-signed.pdf`,
      sha256: 's'.repeat(64),
    },
  });
  await recordVerifiedAgreementSignature({
    agreementId: begun.agreement.agreementId,
    bookingId: booking.bookingId,
    version: 1,
    pdfSha256: sha,
    signerRole: 'CREATOR',
    signerId: CREATOR_ID,
    callbackId: `ws_c_${booking.bookingId}`,
    provider: 'ADZUNOVA_FIRST_PARTY',
    evidence: { ok: true },
    signedPdf: {
      bucket: 'private-vault',
      objectKey: `private/ws/${begun.agreement.agreementId}-signed.pdf`,
      sha256: 's'.repeat(64),
    },
  });

  // Payment capture without Route -> CAPTURED_NO_ROUTE
  const { attempt } = await beginOrReusePaymentAttempt({
    bookingId: booking.bookingId,
    brandId: BRAND_ID,
  });
  const orderId = `order_ws_${Date.now()}`;
  const paymentId = `pay_ws_${Date.now()}`;
  await attachProviderOrderToAttempt({
    attemptId: attempt.attemptId,
    bookingId: booking.bookingId,
    providerOrderId: orderId,
    actorId: BRAND_ID,
  });
  await processVerifiedPaymentWebhook({
    eventId: `evt_ws_${Date.now()}`,
    eventType: 'payment.captured',
    orderId,
    paymentId,
    amountPaise: BigInt(247800),
    currency: 'INR',
    providerStatus: 'captured',
    payloadHash: crypto.createHash('sha256').update(`${orderId}:${paymentId}`).digest('hex'),
  });

  // 1. Agreement v1 remains accessible after capture
  const agrV1 = await getAgreementByBookingAndVersion(booking.bookingId, 1);
  assert.ok(agrV1?.signedPdfSha256);

  // 2. Creator payment summary & workspace enrichment both report ₹1,900.00 (190000 paise) net payout
  const creatorSummary = await getBookingPaymentSummary({
    bookingId: booking.bookingId,
    actorId: CREATOR_ID,
    actorRole: 'CREATOR',
  });
  assert.equal(creatorSummary.roleAmountPaise, '190000');
  assert.equal(creatorSummary.escrowHeldPaise, '200000');
  assert.equal(creatorSummary.creatorFeePaise, '10000');

  const [enriched] = await enrichBookingsWithWorkspaceContext(
    [{ bookingId: booking.bookingId, status: 'PAYMENT_PENDING', quoteSnapshot: { breakdown: { basePrice: 2000, addonsTotal: 0, brandFeeAmount: 100, gstAmount: 378, totalBrandPayable: 2478, creatorFeeAmount: 100, creatorNetPayout: 1900 } } }],
    { checkoutInfraReady: true }
  );
  assert.equal(enriched.workspaceContext.creatorNetPaise, '190000');
  assert.equal(enriched.workspaceContext.holdOrSettlementStatus, 'CAPTURED_NO_ROUTE');
  assert.equal(enriched.workspaceContext.hasSignedPdf, true);
  assert.equal(enriched.workspaceContext.receiptPdfReady, true);

  // 3. Cross-workspace denial
  await assert.rejects(
    () =>
      getBookingPaymentSummary({
        bookingId: booking.bookingId,
        actorId: OUTSIDER_ID,
        actorRole: 'CREATOR',
      }),
    (err) => err?.code === 'BOOKING_FORBIDDEN'
  );

  // 4. Missing agreement record on a non-ACCEPTED booking surfaces agreementMissing/unavailable safely
  const missingBookingId = `bkg_missing_${Date.now()}`;
  const missingEnriched = await enrichBookingsWithWorkspaceContext(
    [{ bookingId: missingBookingId, status: 'PAYMENT_PENDING', quoteSnapshot: { breakdown: { totalBrandPayable: 2478, brandFeeAmount: 100, gstAmount: 378, creatorNetPayout: 1900 } } }],
    { checkoutInfraReady: true }
  );
  assert.equal(missingEnriched[0].workspaceContext.agreementId, null);
  assert.equal(missingEnriched[0].workspaceContext.hasOriginalPdf, false);
  assert.equal(missingEnriched[0].workspaceContext.hasSignedPdf, false);
  assert.equal(missingEnriched[0].workspaceContext.checkoutEligible, false);

  // 5. Historical version lookup returns exact version artifact without overwriting
  const nonExistentVer = await getAgreementByBookingAndVersion(booking.bookingId, 99);
  assert.equal(nonExistentVer, null);
});
