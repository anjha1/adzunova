import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  acceptBooking,
  beginAgreementGeneration,
  closePaymentsDb,
  createBookingRequest,
  finalizeAgreementPdf,
  getPaymentsMongoDb,
  MongoQueueAdapter,
  recordVerifiedAgreementSignature,
  runDuePaymentTimers,
  runPaymentReconciliation,
  scheduleBookingPaymentTimers,
} from '../../packages/payments-db/src/index';
import { runPaymentsIndexBootstrap } from '../../packages/payments-db/src/index-bootstrap.mjs';
import { PaymentsWorker } from '../../apps/web/src/lib/payments/worker';

const BRAND_ID = `brand_m65_${Date.now()}`;
const CREATOR_ID = `creator_m65_${Date.now()}`;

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

test('M6.5 PaymentsWorker Catch-Up, Reconciliation, and Overlap Safety (MongoDB rs0)', async (t) => {
  const boot = await runPaymentsIndexBootstrap('up');
  assert.equal(boot.ok, true);
  const db = await getPaymentsMongoDb();

  t.after(async () => {
    await db.collection('pay_bookings').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_agreements').deleteMany({ bookingId: { $regex: /^bkg_/ } });
    await db.collection('pay_queue_jobs').deleteMany({ dedupKey: { $regex: /^m65_test_/ } });
    await closePaymentsDb();
  });

  await t.test('1. Overlapping worker + timer runs process due booking and queue job once without double-processing', async () => {
    const booking = await createBookingRequest({
      brandId: BRAND_ID,
      brandName: 'Brand M65',
      creatorId: CREATOR_ID,
      creatorName: 'Creator M65',
      itemKind: 'RATE_CARD_ITEM',
      itemKey: `rc_m65_${Date.now()}`,
      rateCardItemId: `rc_m65_${Date.now()}`,
      itemTitle: 'Worker Acceptance Reel',
      pricingType: 'FIXED',
      selectedAddons: [],
      quantity: 1,
      deliveryDate: '2026-12-28',
      brief: 'M6.5 worker catch-up test.',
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
    const sha = crypto.createHash('sha256').update(`pdf_${booking.bookingId}`).digest('hex');
    await finalizeAgreementPdf({
      agreementId: agr.agreementId,
      bookingId: booking.bookingId,
      actorId: BRAND_ID,
      actorRole: 'BRAND',
      pdfBucket: 'private-vault',
      pdfObjectKey: `private/agreements/${booking.bookingId}/v1/original.pdf`,
      pdfSha256: sha,
    });
    await recordVerifiedAgreementSignature({
      agreementId: agr.agreementId,
      bookingId: booking.bookingId,
      version: 1,
      pdfSha256: sha,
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
      pdfSha256: sha,
      signerRole: 'CREATOR',
      signerId: CREATOR_ID,
      callbackId: `cb_c_${booking.bookingId}`,
      provider: 'TEST_ESIGN',
      evidence: { ok: true },
    });

    await scheduleBookingPaymentTimers({
      bookingId: booking.bookingId,
      nowOverride: new Date(Date.now() - 49 * 3600_000),
    });

    const queue = new MongoQueueAdapter();
    await queue.enqueue({
      queueName: 'payments_default',
      jobType: 'NOOP_M65_TEST',
      dedupKey: `m65_test_job_${Date.now()}`,
      payload: { bookingId: booking.bookingId },
      runAt: new Date(Date.now() - 1000),
    });

    const w1 = new PaymentsWorker('m65-w1');
    const w2 = new PaymentsWorker('m65-w2');

    const [t1, t2, d1, d2] = await Promise.all([
      w1.runOnce(),
      w2.runOnce(),
      runDuePaymentTimers({ workerId: w1.workerId }),
      runDuePaymentTimers({ workerId: w2.workerId }),
    ]);

    assert.equal(t1.queueJobsProcessed + t2.queueJobsProcessed, 1);
    assert.equal(d1.expiredCount + d2.expiredCount, 1);

    const t3 = await w1.runOnce();
    const d3 = await runDuePaymentTimers({ workerId: w1.workerId });
    assert.equal(t3.queueJobsProcessed, 0);
    assert.equal(d3.expiredCount, 0);

    const recon = await runPaymentReconciliation();
    assert.equal(typeof recon.openReconItemsCount, 'number');
  });
});
