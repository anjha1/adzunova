import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  acceptBooking,
  attachProviderOrderToAttempt,
  beginAgreementGeneration,
  beginOrReusePaymentAttempt,
  claimOrderCreationLock,
  closePaymentsDb,
  createBookingRequest,
  evaluateAgreementCheckoutReadiness,
  finalizeAgreementPdf,
  getPaymentsMongoDb,
  openBookingDispute,
  processVerifiedPaymentWebhook,
  recordRouteTransferHold,
  recordVerifiedAgreementSignature,
  releaseRouteHoldForBooking,
  resolveBookingDispute,
  runDuePaymentTimers,
} from '../../packages/payments-db/src/index';
import { runPaymentsIndexBootstrap } from '../../packages/payments-db/src/index-bootstrap.mjs';
import { loadPaymentsEnv } from '../../apps/web/src/lib/payments/env';
import { RazorpayGatewayAdapter } from '../../apps/web/src/lib/payments/razorpay-adapter';

const BRAND_ID = `brand_dsp_${Date.now()}`;
const CREATOR_ID = `creator_dsp_${Date.now()}`;
const OUTSIDER_ID = `outsider_dsp_${Date.now()}`;
const ADMIN_MAKER = `admin_maker_${Date.now()}`;
const ADMIN_CHECKER = `admin_checker_${Date.now()}`;

const quoteSnap = {
  breakdown: {
    basePrice: 2600,
    addonsTotal: 0,
    brandFeeAmount: 130,
    gstAmount: 491.4,
    totalBrandPayable: 3221.4,
    creatorNetPayout: 2470,
  },
};

async function createSignedBooking(suffix) {
  const booking = await createBookingRequest({
    brandId: BRAND_ID,
    brandName: 'Test Brand',
    creatorId: CREATOR_ID,
    creatorName: 'Test Creator',
    itemKind: 'RATE_CARD_ITEM',
    itemKey: `rc_${suffix}`,
    itemTitle: `Dispute test booking ${suffix}`,
    pricingType: 'FIXED',
    selectedAddons: [],
    quantity: 1,
    deliveryDate: '2026-12-31',
    brief: `Dispute test booking ${suffix}`,
    referenceLinks: [],
    assetIds: [],
    quoteSnapshot: quoteSnap,
    feeConfigVersion: 'cfg_2026_q4',
    rateCardItemVersion: 1,
  });
  await acceptBooking({ bookingId: booking.bookingId, creatorId: CREATOR_ID });
  const begun = await beginAgreementGeneration({
    bookingId: booking.bookingId,
    actorId: BRAND_ID,
    actorRole: 'BRAND',
    templateVersion: 'tpl_v4_2026_11',
    termsSnapshot: { bookingId: booking.bookingId },
  });
  const sha = crypto.createHash('sha256').update(`dsp-${booking.bookingId}`).digest('hex');
  await finalizeAgreementPdf({
    agreementId: begun.agreement.agreementId,
    bookingId: booking.bookingId,
    pdfBucket: 'adzunova-dev-private',
    pdfObjectKey: `private/dsp/${begun.agreement.agreementId}.pdf`,
    pdfSha256: sha,
    pdfSizeBytes: 512,
    provider: 'UNCONFIGURED',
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
    callbackId: `dsp_b_${booking.bookingId}`,
    provider: 'TEST',
    evidence: { ok: true },
  });
  await recordVerifiedAgreementSignature({
    agreementId: begun.agreement.agreementId,
    bookingId: booking.bookingId,
    version: 1,
    pdfSha256: sha,
    signerRole: 'CREATOR',
    signerId: CREATOR_ID,
    callbackId: `dsp_c_${booking.bookingId}`,
    provider: 'TEST',
    evidence: { ok: true },
  });
  return booking;
}

async function createFundedBookingWithHold(suffix) {
  const db = await getPaymentsMongoDb();
  const booking = await createSignedBooking(suffix);

  const { attempt } = await beginOrReusePaymentAttempt({
    bookingId: booking.bookingId,
    brandId: BRAND_ID,
  });
  const orderId = `order_dsp_${suffix}_${Date.now()}`;
  const paymentId = `pay_dsp_${suffix}_${Date.now()}`;
  await attachProviderOrderToAttempt({
    attemptId: attempt.attemptId,
    bookingId: booking.bookingId,
    providerOrderId: orderId,
    actorId: BRAND_ID,
  });
  await processVerifiedPaymentWebhook({
    eventId: `evt_${suffix}_${Date.now()}`,
    eventType: 'payment.captured',
    orderId,
    paymentId,
    amountPaise: BigInt(322140),
    currency: 'INR',
    payloadHash: crypto.createHash('sha256').update(`${orderId}:${paymentId}`).digest('hex'),
  });
  await recordRouteTransferHold({
    bookingId: booking.bookingId,
    attemptId: attempt.attemptId,
    paymentId,
    linkedAccountId: `acc_${CREATOR_ID}`,
    transferId: `trf_${suffix}_${Date.now()}`,
    transferAmountPaise: BigInt(247000),
    currency: 'INR',
    onHold: true,
    providerStatus: 'pending',
    operationId: `op_${suffix}_${Date.now()}`,
    actorId: 'SYSTEM',
  });

  // Mark booking COMPLETED to simulate release-deadline state
  await db.collection('pay_bookings').updateOne(
    { bookingId: booking.bookingId },
    { $set: { status: 'COMPLETED', updatedAt: new Date() } }
  );

  return { bookingId: booking.bookingId, attemptId: attempt.attemptId, orderId, paymentId };
}

test('Payments Hardening: Key mismatch, Concurrent Lock, Disputes, Maker-Checker & Q-04', async (t) => {
  await runPaymentsIndexBootstrap('up');
  const db = await getPaymentsMongoDb();

  t.after(async () => {
    const owned = await db
      .collection('pay_bookings')
      .find({ brandId: BRAND_ID }, { projection: { bookingId: 1 } })
      .toArray();
    const ownedIds = owned.map((b) => String(b.bookingId));
    await db.collection('pay_disputes').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_bookings').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_payment_attempts').deleteMany({ brandId: BRAND_ID });
    if (ownedIds.length > 0) {
      await db.collection('pay_agreements').deleteMany({ bookingId: { $in: ownedIds } });
    }
    await closePaymentsDb();
  });

  await t.test('1. Public key mismatch and test/live isolation are enforced', () => {
    const mismatchEnv = loadPaymentsEnv({
      FEATURE_PAYMENTS: 'true',
      RAZORPAY_MODE: 'test',
      RAZORPAY_API_KEY: 'rzp_test_serverKey111111',
      RAZORPAY_API_SECRET: 'rzp_test_secret_11111111',
      NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_test_staleKey222222',
      RAZORPAY_WEBHOOK_SECRET: 'whsec_test_11111111',
    });
    assert.equal(mismatchEnv.publicKeyMatchesServerKey, false);

    assert.throws(
      () =>
        new RazorpayGatewayAdapter({
          FEATURE_PAYMENTS: 'true',
          RAZORPAY_MODE: 'test',
          RAZORPAY_KEY_ID: 'rzp_live_forbiddenInTest',
          RAZORPAY_KEY_SECRET: 'secret',
        }),
      (err) => err?.code === 'RAZORPAY_LIVE_KEY_REFUSED'
    );
  });

  await t.test('2. Concurrent Pay Now lock prevents duplicate order creation', async () => {
    const booking = await createSignedBooking('lock');

    const { attempt } = await beginOrReusePaymentAttempt({
      bookingId: booking.bookingId,
      brandId: BRAND_ID,
    });

    const [lockA, lockB] = await Promise.all([
      claimOrderCreationLock({ attemptId: attempt.attemptId, leaseOwner: 'worker_a' }),
      claimOrderCreationLock({ attemptId: attempt.attemptId, leaseOwner: 'worker_b' }),
    ]);
    assert.notEqual(lockA, lockB, 'Exactly one concurrent checkout caller must acquire the order lock');
  });

  await t.test('3. Dispute at release deadline blocks release & enforces Maker-Checker resolution', async () => {
    const { bookingId } = await createFundedBookingWithHold('race1');

    // Outsider cannot open dispute
    await assert.rejects(
      () =>
        openBookingDispute({
          bookingId,
          actorId: OUTSIDER_ID,
          actorRole: 'BRAND',
          reason: 'Unauthorized',
          description: 'Should fail',
        }),
      (err) => err?.code === 'DISPUTE_FORBIDDEN'
    );

    // Brand opens dispute right at release deadline
    const dispute = await openBookingDispute({
      bookingId,
      actorId: BRAND_ID,
      actorRole: 'BRAND',
      reason: 'Deliverable does not match brief',
      description: 'Missing brand mention in reel',
    });
    assert.equal(dispute.status, 'OPEN');

    // Release attempt must be blocked while frozen
    await assert.rejects(
      () =>
        releaseRouteHoldForBooking({
          bookingId,
          actorId: 'SYSTEM',
          actorRole: 'SYSTEM',
          releaseAdapter: {
            async releaseTransferHold() {
              throw new Error('Must not call provider while disputed');
            },
            async fetchTransfer() {
              throw new Error('Must not call provider while disputed');
            },
          },
        }),
      (err) => err?.code === 'RELEASE_BLOCKED_BY_DISPUTE_OR_REFUND'
    );

    // Same admin cannot act as both maker and checker
    await assert.rejects(
      () =>
        resolveBookingDispute({
          disputeId: dispute.disputeId,
          makerAdminId: ADMIN_MAKER,
          checkerAdminId: ADMIN_MAKER,
          resolution: 'DISMISS',
          notes: 'Self approval must fail',
        }),
      (err) => err?.code === 'MAKER_CHECKER_REQUIRED'
    );

    // Distinct checker resolves with REFUND
    const resolved = await resolveBookingDispute({
      disputeId: dispute.disputeId,
      makerAdminId: ADMIN_MAKER,
      checkerAdminId: ADMIN_CHECKER,
      resolution: 'REFUND',
      notes: 'Brand claim upheld with maker-checker approval',
      gateway: {
        async createRefund({ paymentId, amountPaise }) {
          return {
            id: `rfnd_${Date.now()}`,
            paymentId,
            amount: Number(amountPaise),
            currency: 'INR',
            status: 'processed',
          };
        },
        async fetchPaymentRefunds() {
          return [];
        },
      },
    });
    assert.equal(resolved.dispute.status, 'RESOLVED_REFUND');
    assert.equal(resolved.refundResult?.amountPaise, '322140');
  });

  await t.test('4. Q-04 auto-refund gate keeps funds protected without auto-refunding', async () => {
    const res = await runDuePaymentTimers({
      refundGateway: {
        async createRefund() {
          throw new Error('Q-04 must block automatic refund');
        },
        async fetchPaymentRefunds() {
          return [];
        },
      },
    });
    assert.equal(typeof res.blockedCount, 'number');
    assert.equal(res.refundedCount, 0);
  });

  await t.test('5. Agreement checkout readiness: ADZUNOVA_FIRST_PARTY signed passes; one-sided, missing PDF, and superseded stay blocked', () => {
    const validFirstParty = {
      agreementId: 'agr_fp_ok',
      version: 2,
      isActive: true,
      status: 'SIGNED',
      provider: 'ADZUNOVA_FIRST_PARTY',
      brandSignedAt: new Date(),
      creatorSignedAt: new Date(),
      brandSignerId: 'brand_1',
      creatorSignerId: 'creator_1',
      pdfSha256: 'a'.repeat(64),
      signedPdfObjectKey: 'private/eec4/agreements/bkg/agr-signed-v2.pdf',
      signedPdfSha256: 'b'.repeat(64),
    };
    assert.equal(evaluateAgreementCheckoutReadiness(validFirstParty).eligible, true);

    const oneSided = { ...validFirstParty, creatorSignedAt: null, creatorSignerId: null, status: 'PENDING_SIGNATURES' };
    assert.equal(evaluateAgreementCheckoutReadiness(oneSided).eligible, false);

    const missingSignedPdf = { ...validFirstParty, signedPdfObjectKey: null };
    assert.equal(evaluateAgreementCheckoutReadiness(missingSignedPdf).eligible, false);

    const superseded = { ...validFirstParty, isActive: false, status: 'SUPERSEDED' };
    assert.equal(evaluateAgreementCheckoutReadiness(superseded).eligible, false);
  });
});
