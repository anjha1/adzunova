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
  getBrandFinanceData,
  getCreatorFinanceData,
  getPaymentsMongoDb,
  processVerifiedPaymentWebhook,
  recordVerifiedAgreementSignature,
} from '../../packages/payments-db/src/index';
import { generatePaymentReceiptPdf } from '../../apps/web/src/lib/payments/receipt-pdf';

const BRAND_ID = `brand_fin_${Date.now()}`;
const CREATOR_ID = `creator_fin_${Date.now()}`;
const OUTSIDER_ID = `outsider_fin_${Date.now()}`;

const quoteSnap = {
  breakdown: {
    basePrice: 2000,
    addonsTotal: 0,
    brandFeeAmount: 100,
    gstAmount: 378,
    totalBrandPayable: 2478,
    creatorFeeAmount: 100,
    creatorNetPayout: 1900,
  },
};

test('Finance & Receipts: CAPTURED_NO_ROUTE, duplicate webhook, PDF receipt, totals & cross-workspace denial', async (t) => {
  const db = await getPaymentsMongoDb();

  t.after(async () => {
    const owned = await db
      .collection('pay_bookings')
      .find({ brandId: BRAND_ID }, { projection: { bookingId: 1 } })
      .toArray();
    const ownedIds = owned.map((b) => String(b.bookingId));
    await db.collection('pay_bookings').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_payment_attempts').deleteMany({ brandId: BRAND_ID });
    if (ownedIds.length > 0) {
      await db.collection('pay_agreements').deleteMany({ bookingId: { $in: ownedIds } });
      await db.collection('pay_ledger_entries').deleteMany({ bookingId: { $in: ownedIds } });
    }
    await closePaymentsDb();
  });

  const booking = await createBookingRequest({
    brandId: BRAND_ID,
    brandName: 'Finance Test Brand',
    creatorId: CREATOR_ID,
    creatorName: 'Finance Test Creator',
    itemKind: 'RATE_CARD_ITEM',
    itemKey: `rc_fin_${Date.now()}`,
    itemTitle: 'Instagram Sponsored Reel',
    pricingType: 'FIXED',
    selectedAddons: [],
    quantity: 1,
    deliveryDate: '2026-12-31',
    brief: 'Finance & receipt verification test',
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
  const sha = crypto.createHash('sha256').update(`fin-${booking.bookingId}`).digest('hex');
  await finalizeAgreementPdf({
    agreementId: begun.agreement.agreementId,
    bookingId: booking.bookingId,
    pdfBucket: 'adzunova-dev-private',
    pdfObjectKey: `private/fin/${begun.agreement.agreementId}.pdf`,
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
    callbackId: `fin_b_${booking.bookingId}`,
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
    callbackId: `fin_c_${booking.bookingId}`,
    provider: 'TEST',
    evidence: { ok: true },
  });

  const { attempt } = await beginOrReusePaymentAttempt({
    bookingId: booking.bookingId,
    brandId: BRAND_ID,
  });
  const orderId = `order_fin_${Date.now()}`;
  const paymentId = `pay_fin_${Date.now()}`;
  await attachProviderOrderToAttempt({
    attemptId: attempt.attemptId,
    bookingId: booking.bookingId,
    providerOrderId: orderId,
    actorId: BRAND_ID,
  });

  // 1. Capture without Route -> CAPTURED_HOLD_PENDING + 1 receipt + 1 ledger journal
  const payloadHash = crypto.createHash('sha256').update(`${orderId}:${paymentId}`).digest('hex');
  const firstEventId = `evt_fin_1_${Date.now()}`;
  const cap1 = await processVerifiedPaymentWebhook({
    eventId: firstEventId,
    eventType: 'payment.captured',
    orderId,
    paymentId,
    amountPaise: BigInt(247800),
    currency: 'INR',
    payloadHash,
  });
  assert.equal(cap1.outcome, 'CAPTURED_HOLD_PENDING');
  assert.ok(cap1.receiptNumber);

  // 2. Duplicate eventId replay -> DUPLICATE_EVENT; different eventId for same payment -> same receipt & 1 ledger entry
  const dupEvt = await processVerifiedPaymentWebhook({
    eventId: firstEventId,
    eventType: 'payment.captured',
    orderId,
    paymentId,
    amountPaise: BigInt(247800),
    currency: 'INR',
    payloadHash,
  });
  assert.equal(dupEvt.outcome, 'DUPLICATE');

  const cap2 = await processVerifiedPaymentWebhook({
    eventId: `evt_fin_2_${Date.now()}`,
    eventType: 'order.paid',
    orderId,
    paymentId,
    amountPaise: BigInt(247800),
    currency: 'INR',
    payloadHash,
  });
  assert.equal(cap2.receiptNumber, cap1.receiptNumber);
  const ledgerCount = await db.collection('pay_ledger_entries').countDocuments({ bookingId: booking.bookingId });
  assert.equal(ledgerCount, 1);

  // 3. Brand & Creator Finance totals separate captured-without-hold and keep test/live isolated
  const brandFin = await getBrandFinanceData(BRAND_ID, { mode: 'TEST' });
  assert.equal(brandFin.summary.totalPaidPaise, '247800');
  assert.equal(brandFin.summary.capturedWithoutHoldPaise, '247800');
  assert.equal(brandFin.summary.fundsOnHoldPaise, '0');
  assert.equal(brandFin.transactions.length, 1);

  const brandLiveFin = await getBrandFinanceData(BRAND_ID, { mode: 'LIVE' });
  assert.equal(brandLiveFin.summary.totalPaidPaise, '0');
  assert.equal(brandLiveFin.transactions.length, 0);

  const creatorFin = await getCreatorFinanceData(CREATOR_ID, { mode: 'TEST' });
  assert.equal(creatorFin.summary.grossEarningsPaise, '200000');
  assert.equal(creatorFin.summary.platformFeesDeductedPaise, '10000');
  assert.equal(creatorFin.summary.netEarningsPaise, '190000');
  assert.equal(creatorFin.summary.capturedWithoutHoldPaise, '190000');
  assert.equal(creatorFin.summary.availableForPayoutPaise, '0');

  // 4. Receipt PDF generation produces valid PDF buffer
  const { pdfBuffer } = await generatePaymentReceiptPdf({
    receiptNumber: cap1.receiptNumber,
    bookingId: booking.bookingId,
    brandName: 'Finance Test Brand',
    creatorName: 'Finance Test Creator',
    itemTitle: 'Instagram Sponsored Reel',
    amountPaise: BigInt(247800),
    currency: 'INR',
    providerOrderId: orderId,
    providerPaymentId: paymentId,
    holdOrSettlementStatus: 'CAPTURED_NO_ROUTE',
    capturedAtIso: new Date().toISOString(),
    isTestMode: true,
  });
  assert.equal(pdfBuffer.subarray(0, 5).toString('utf8'), '%PDF-');

  // 5. Cross-workspace denial
  await assert.rejects(
    () =>
      getBookingPaymentSummary({
        bookingId: booking.bookingId,
        actorId: OUTSIDER_ID,
        actorRole: 'BRAND',
      }),
    (err) => err?.code === 'BOOKING_FORBIDDEN'
  );
});
