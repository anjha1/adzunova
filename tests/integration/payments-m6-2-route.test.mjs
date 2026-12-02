import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  acceptBooking,
  attachProviderOrderToAttempt,
  beginAgreementGeneration,
  beginOrReusePaymentAttempt,
  closePaymentsDb,
  createBookingRequest,
  finalizeAgreementPdf,
  getBookingPaymentSummary,
  getPaymentsMongoDb,
  processRouteWebhookEvent,
  processVerifiedPaymentWebhook,
  recordRouteTransferHold,
  recordVerifiedAgreementSignature,
  releaseRouteHoldForBooking,
  verifyAuditHashChain,
} from '../../packages/payments-db/src/index';
import { runPaymentsIndexBootstrap } from '../../packages/payments-db/src/index-bootstrap.mjs';

const BRAND_ID = `brand_m62_${Date.now()}`;
const CREATOR_ID = `creator_m62_${Date.now()}`;

const sampleQuote = {
  breakdown: {
    basePrice: 10000,
    addonsTotal: 0,
    brandFeeAmount: 500,
    gstAmount: 1890,
    totalBrandPayable: 12390,
    creatorNetPayout: 9500,
  },
};

async function createSignedBooking(db) {
  const booking = await createBookingRequest({
    brandId: BRAND_ID,
    brandName: 'Brand M62',
    creatorId: CREATOR_ID,
    creatorName: 'Creator M62',
    itemKind: 'RATE_CARD_ITEM',
    itemKey: `rc_m62_${Date.now()}_${Math.random()}`,
    rateCardItemId: `rc_m62_${Date.now()}`,
    itemTitle: 'YouTube Integration M62',
    pricingType: 'FIXED',
    selectedAddons: [],
    quantity: 1,
    deliveryDate: '2026-12-25',
    brief: 'M6.2 Route hold, release, and settlement verification.',
    referenceLinks: [],
    assetIds: [],
    quoteSnapshot: sampleQuote,
    feeConfigVersion: 'cfg_2026_q4',
    rateCardItemVersion: 1,
  });
  await acceptBooking({ bookingId: booking.bookingId, creatorId: CREATOR_ID });

  const { agreement: agr } = await beginAgreementGeneration({
    bookingId: booking.bookingId,
    actorId: BRAND_ID,
    actorRole: 'BRAND',
    templateVersion: 'tpl_test_approved',
    termsSnapshot: { bookingId: booking.bookingId },
  });
  const pdfSha256 = crypto.createHash('sha256').update(`pdf_${booking.bookingId}`).digest('hex');
  await finalizeAgreementPdf({
    agreementId: agr.agreementId,
    bookingId: booking.bookingId,
    actorId: BRAND_ID,
    actorRole: 'BRAND',
    pdfBucket: 'private-vault',
    pdfObjectKey: `private/agreements/${booking.bookingId}/v1/original.pdf`,
    pdfSha256,
  });
  await recordVerifiedAgreementSignature({
    agreementId: agr.agreementId,
    bookingId: booking.bookingId,
    version: 1,
    pdfSha256,
    signerRole: 'BRAND',
    signerId: BRAND_ID,
    callbackId: `cb_b_${booking.bookingId}`,
    provider: 'TEST_ESIGN',
    evidence: { ok: true },
  });
  await recordVerifiedAgreementSignature({
    agreementId: agr.agreementId,
    bookingId: booking.bookingId,
    version: 1,
    pdfSha256,
    signerRole: 'CREATOR',
    signerId: CREATOR_ID,
    callbackId: `cb_c_${booking.bookingId}`,
    provider: 'TEST_ESIGN',
    evidence: { ok: true },
  });

  return booking;
}

test('M6.2 Razorpay Route Hold, Release, Timeout Recovery, Dispute Block, and Settlement (MongoDB rs0)', async (t) => {
  const boot = await runPaymentsIndexBootstrap('up');
  assert.equal(boot.ok, true);
  const db = await getPaymentsMongoDb();

  t.after(async () => {
    await db.collection('pay_bookings').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_agreements').deleteMany({ bookingId: { $regex: /^bkg_/ } });
    await db.collection('pay_payment_attempts').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_route_transfers').deleteMany({ bookingId: { $regex: /^bkg_/ } });
    await closePaymentsDb();
  });

  await t.test('1. Capture -> Route hold confirmed -> FUNDS_SECURED; release blocked before COMPLETED & when DISPUTED', async () => {
    const booking = await createSignedBooking(db);
    const { attempt } = await beginOrReusePaymentAttempt({
      bookingId: booking.bookingId,
      brandId: BRAND_ID,
    });
    const orderId = `order_m62_${Date.now()}`;
    const paymentId = `pay_m62_${Date.now()}`;
    await attachProviderOrderToAttempt({
      attemptId: attempt.attemptId,
      bookingId: booking.bookingId,
      providerOrderId: orderId,
      actorId: BRAND_ID,
    });

    // Capture without Route first -> CAPTURED_NO_ROUTE
    const cap = await processVerifiedPaymentWebhook({
      eventId: `evt_m62_cap_${Date.now()}`,
      eventType: 'payment.captured',
      orderId,
      paymentId,
      amountPaise: BigInt(1239000),
      currency: 'INR',
      providerStatus: 'captured',
      payloadHash: 'a'.repeat(64),
      routeHoldVerified: false,
    });
    assert.equal(cap.outcome, 'CAPTURED_HOLD_PENDING');

    // Confirm Route on_hold=true -> ROUTE_HELD & FUNDS_SECURED
    const transferId = `trf_m62_${Date.now()}`;
    const held = await recordRouteTransferHold({
      bookingId: booking.bookingId,
      attemptId: attempt.attemptId,
      paymentId,
      transferId,
      linkedAccountId: 'acc_creator_test_1',
      transferAmountPaise: BigInt(1000000),
      onHold: true,
      providerStatus: 'pending',
      operationId: `route_hold:${booking.bookingId}:${paymentId}`,
    });
    assert.equal(held.holdOrSettlementStatus, 'ROUTE_HELD');
    assert.equal(held.bookingStatus, 'FUNDS_SECURED');

    // Duplicate Route hold idempotency
    const heldDup = await recordRouteTransferHold({
      bookingId: booking.bookingId,
      attemptId: attempt.attemptId,
      paymentId,
      transferId,
      linkedAccountId: 'acc_creator_test_1',
      transferAmountPaise: BigInt(1000000),
      onHold: true,
      providerStatus: 'pending',
      operationId: `route_hold:${booking.bookingId}:${paymentId}`,
    });
    assert.equal(heldDup.duplicate, true);

    // Release blocked while booking is FUNDS_SECURED (not COMPLETED)
    await assert.rejects(
      () =>
        releaseRouteHoldForBooking({
          bookingId: booking.bookingId,
          actorId: BRAND_ID,
          actorRole: 'BRAND',
          releaseAdapter: {
            async releaseTransferHold() {
              throw new Error('should not call');
            },
            async fetchTransfer() {
              throw new Error('should not call');
            },
          },
        }),
      /COMPLETED/
    );

    // Simulate DISPUTED / frozen blocking release even if COMPLETED
    await db.collection('pay_bookings').updateOne(
      { bookingId: booking.bookingId },
      { $set: { status: 'COMPLETED', isFrozen: true, freezeReason: 'Dispute open' } }
    );
    await assert.rejects(
      () =>
        releaseRouteHoldForBooking({
          bookingId: booking.bookingId,
          actorId: BRAND_ID,
          actorRole: 'BRAND',
          releaseAdapter: {
            async releaseTransferHold() {
              throw new Error('should not call');
            },
            async fetchTransfer() {
              throw new Error('should not call');
            },
          },
        }),
      /frozen\/disputed/
    );

    // Unfreeze -> release with ambiguous timeout recovery -> RELEASE_REQUESTED
    await db.collection('pay_bookings').updateOne(
      { bookingId: booking.bookingId },
      { $set: { isFrozen: false, freezeReason: null } }
    );
    let releaseCalls = 0;
    let fetchCalls = 0;
    const rel = await releaseRouteHoldForBooking({
      bookingId: booking.bookingId,
      actorId: BRAND_ID,
      actorRole: 'BRAND',
      releaseAdapter: {
        async releaseTransferHold() {
          releaseCalls += 1;
          throw new Error('ETIMEDOUT after provider succeeded');
        },
        async fetchTransfer() {
          fetchCalls += 1;
          return { onHold: false, status: 'pending', settlementStatus: null };
        },
      },
    });
    assert.equal(releaseCalls, 1);
    assert.equal(fetchCalls, 1);
    assert.equal(rel.reconciledAfterTimeout, true);
    assert.equal(rel.releaseStatus, 'RELEASE_REQUESTED');

    // 1) transfer.processed only confirms release, NOT settlement
    const trfEvtId = `evt_trf_proc_${Date.now()}`;
    const released = await processRouteWebhookEvent({
      eventId: trfEvtId,
      eventType: 'transfer.processed',
      transferId,
      paymentId,
      amountPaise: BigInt(1000000),
      currency: 'INR',
      providerStatus: 'processed',
      settlementStatus: 'pending',
      onHold: false,
      payloadHash: 't'.repeat(64),
    });
    assert.equal(released.outcome, 'TRANSFER_RELEASED_SETTLEMENT_PENDING');

    const midSummary = await getBookingPaymentSummary({
      bookingId: booking.bookingId,
      actorId: CREATOR_ID,
      actorRole: 'CREATOR',
    });
    assert.equal(midSummary.holdOrSettlementStatus, 'ROUTE_HELD');
    assert.equal(midSummary.settlementStatus, 'PENDING');

    // 2) settlement.processed confirms actual settlement -> SETTLED_VIA_ROUTE + duplicate idempotency
    const settleEvtId = `evt_settle_proc_${Date.now()}`;
    const settled1 = await processRouteWebhookEvent({
      eventId: settleEvtId,
      eventType: 'settlement.processed',
      transferId,
      paymentId,
      amountPaise: BigInt(1000000),
      currency: 'INR',
      providerStatus: 'processed',
      settlementStatus: 'settled',
      onHold: false,
      payloadHash: 's'.repeat(64),
    });
    assert.equal(settled1.outcome, 'SETTLED_VIA_ROUTE');

    const settledDup = await processRouteWebhookEvent({
      eventId: settleEvtId,
      eventType: 'settlement.processed',
      transferId,
      paymentId,
      amountPaise: BigInt(1000000),
      currency: 'INR',
      providerStatus: 'processed',
      settlementStatus: 'settled',
      onHold: false,
      payloadHash: 's'.repeat(64),
    });
    assert.equal(settledDup.outcome, 'DUPLICATE');

    const brandSummary = await getBookingPaymentSummary({
      bookingId: booking.bookingId,
      actorId: BRAND_ID,
      actorRole: 'BRAND',
    });
    const creatorSummary = await getBookingPaymentSummary({
      bookingId: booking.bookingId,
      actorId: CREATOR_ID,
      actorRole: 'CREATOR',
    });
    assert.equal(brandSummary.holdOrSettlementStatus, 'SETTLED_VIA_ROUTE');
    assert.equal(brandSummary.roleAmountPaise, '1239000');
    assert.equal(creatorSummary.roleAmountPaise, '1000000');
    assert.equal(creatorSummary.settlementStatus, 'SETTLED');

    const chain = await verifyAuditHashChain();
    assert.equal(chain.ok, true);
  });
});
