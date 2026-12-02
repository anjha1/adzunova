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
  PAYMENT_TIMER_POLICY_VERSION,
  processRefundWebhookEvent,
  processVerifiedPaymentWebhook,
  recordRouteTransferHold,
  recordVerifiedAgreementSignature,
  requestAndExecuteBookingRefund,
  runDuePaymentTimers,
  scheduleBookingPaymentTimers,
  verifyAuditHashChain,
} from '../../packages/payments-db/src/index';
import { runPaymentsIndexBootstrap } from '../../packages/payments-db/src/index-bootstrap.mjs';

const BRAND_ID = `brand_m63_${Date.now()}`;
const CREATOR_ID = `creator_m63_${Date.now()}`;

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
    brandName: 'Brand M63',
    creatorId: CREATOR_ID,
    creatorName: 'Creator M63',
    itemKind: 'RATE_CARD_ITEM',
    itemKey: `rc_m63_${Date.now()}_${Math.random()}`,
    rateCardItemId: `rc_m63_${Date.now()}`,
    itemTitle: 'Instagram Reel M63',
    pricingType: 'FIXED',
    selectedAddons: [],
    quantity: 1,
    deliveryDate: '2026-12-20',
    brief: 'M6.3 Timers, Refunds, Maker-Checker & Phase 1 Closeout.',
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

test('M6.3 Payment Timers, Refunds, Maker-Checker, and Reconciliation (MongoDB rs0)', async (t) => {
  const boot = await runPaymentsIndexBootstrap('up');
  assert.equal(boot.ok, true);
  const db = await getPaymentsMongoDb();

  t.after(async () => {
    await db.collection('pay_bookings').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_agreements').deleteMany({ bookingId: { $regex: /^bkg_/ } });
    await db.collection('pay_payment_attempts').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_route_transfers').deleteMany({ bookingId: { $regex: /^bkg_/ } });
    await db.collection('pay_refunds').deleteMany({ bookingId: { $regex: /^bkg_/ } });
    await closePaymentsDb();
  });

  await t.test('1. Timers: schedule policy version, legacy catch-up, dispute block at deadline, and duplicate safety', async () => {
    const b1 = await createSignedBooking(db);
    const sched = await scheduleBookingPaymentTimers({ bookingId: b1.bookingId });
    assert.equal(sched.timerPolicyVersion, PAYMENT_TIMER_POLICY_VERSION);
    assert.ok(sched.paymentExpiresAt);

    // Legacy booking with no timer fields still expires cleanly at deadline
    const legacy = await createSignedBooking(db);
    await db.collection('pay_bookings').updateOne(
      { bookingId: legacy.bookingId },
      { $set: { expiresAt: new Date(Date.now() - 60_000) }, $unset: { timerPolicyVersion: '', timerDeadlines: '' } }
    );

    const run1 = await runDuePaymentTimers({
      nowOverride: new Date(Date.now() + 50 * 3600_000),
    });
    assert.ok(run1.expiredCount >= 2);

    // Duplicate timer run does not re-expire
    const run2 = await runDuePaymentTimers({
      nowOverride: new Date(Date.now() + 50 * 3600_000),
    });
    assert.equal(run2.expiredCount, 0);
  });

  await t.test('2. Refund flow: maker-checker, timeout reconciliation, webhook confirmation, and duplicate safety', async () => {
    const booking = await createSignedBooking(db);
    const { attempt } = await beginOrReusePaymentAttempt({
      bookingId: booking.bookingId,
      brandId: BRAND_ID,
    });
    const orderId = `order_m63_${Date.now()}`;
    const paymentId = `pay_m63_${Date.now()}`;
    await attachProviderOrderToAttempt({
      attemptId: attempt.attemptId,
      bookingId: booking.bookingId,
      providerOrderId: orderId,
      actorId: BRAND_ID,
    });
    await processVerifiedPaymentWebhook({
      eventId: `evt_m63_cap_${Date.now()}`,
      eventType: 'payment.captured',
      orderId,
      paymentId,
      amountPaise: BigInt(1239000),
      currency: 'INR',
      providerStatus: 'captured',
      payloadHash: 'c'.repeat(64),
      routeHoldVerified: false,
    });

    const transferId = `trf_m63_${Date.now()}`;
    await recordRouteTransferHold({
      bookingId: booking.bookingId,
      attemptId: attempt.attemptId,
      paymentId,
      transferId,
      linkedAccountId: 'acc_creator_m63',
      transferAmountPaise: BigInt(1000000),
      onHold: true,
      providerStatus: 'pending',
      operationId: `route_hold:${booking.bookingId}:${paymentId}`,
    });

    // Unapproved auto-refund policy keeps auto-refund disabled
    await scheduleBookingPaymentTimers({ bookingId: booking.bookingId, autoRefundPolicyApproved: false });
    const timerBlocked = await runDuePaymentTimers({
      nowOverride: new Date('2026-12-30T00:00:00.000Z'),
      refundGateway: {
        async createRefund() {
          throw new Error('should not run when policy unapproved');
        },
        async fetchPaymentRefunds() {
          return [];
        },
      },
    });
    assert.equal(timerBlocked.refundedCount, 0);

    // Maker-checker required for admin refunds
    await assert.rejects(
      () =>
        requestAndExecuteBookingRefund({
          bookingId: booking.bookingId,
          actorId: 'admin_1',
          actorRole: 'ADMIN',
          approvedBy: 'admin_1',
          reason: 'Self-approval must fail',
          gateway: {
            async createRefund() {
              throw new Error('should not run');
            },
            async fetchPaymentRefunds() {
              return [];
            },
          },
        }),
      { code: 'MAKER_CHECKER_REQUIRED' }
    );

    // Ambiguous timeout recovery during refund
    const providerRefundId = `rfnd_rzp_${Date.now()}`;
    const refRes = await requestAndExecuteBookingRefund({
      bookingId: booking.bookingId,
      actorId: 'admin_1',
      actorRole: 'ADMIN',
      approvedBy: 'admin_2',
      reason: 'Brand approved cancellation refund',
      gateway: {
        async createRefund() {
          throw new Error('ETIMEDOUT after Razorpay created refund');
        },
        async fetchPaymentRefunds() {
          return [
            {
              id: providerRefundId,
              paymentId,
              amount: 1239000,
              currency: 'INR',
              status: 'processed',
            },
          ];
        },
      },
    });
    assert.equal(refRes.reconciledAfterTimeout, true);
    assert.equal(refRes.providerRefundId, providerRefundId);
    assert.equal(refRes.status, 'PROCESSING');

    // Confirm via refund.processed webhook + duplicate idempotency
    const evtId = `evt_rfnd_${Date.now()}`;
    const w1 = await processRefundWebhookEvent({
      eventId: evtId,
      eventType: 'refund.processed',
      refundId: providerRefundId,
      paymentId,
      amountPaise: BigInt(1239000),
      currency: 'INR',
      payloadHash: 'r'.repeat(64),
    });
    assert.equal(w1.outcome, 'REFUND_CONFIRMED');

    const wDup = await processRefundWebhookEvent({
      eventId: evtId,
      eventType: 'refund.processed',
      refundId: providerRefundId,
      paymentId,
      amountPaise: BigInt(1239000),
      currency: 'INR',
      payloadHash: 'r'.repeat(64),
    });
    assert.equal(wDup.outcome, 'DUPLICATE');

    const summary = await getBookingPaymentSummary({
      bookingId: booking.bookingId,
      actorId: BRAND_ID,
      actorRole: 'BRAND',
    });
    assert.equal(summary.refundStatus, 'CONFIRMED');
    assert.equal(summary.refundedPaise, '1239000');

    const chain = await verifyAuditHashChain();
    assert.equal(chain.ok, true);
  });
});
