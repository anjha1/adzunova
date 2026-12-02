import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addOrReplaceCreatorBankAccount,
  applyBankAccountValidationResult,
  closePaymentsDb,
  createBookingRequest,
  getCreatorWalletSummary,
  getPaymentsMongoDb,
  runPaymentReconciliation,
} from '../../packages/payments-db/src/index';
import { runPaymentsIndexBootstrap } from '../../packages/payments-db/src/index-bootstrap.mjs';

const BRAND_ID = `brand_m8c_${Date.now()}`;
const CREATOR_ID = `creator_m8c_${Date.now()}`;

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

test('M8 Closeout: Missed Timer Recovery & Bank Account Version Binding (MongoDB rs0)', async (t) => {
  const boot = await runPaymentsIndexBootstrap('up');
  assert.equal(boot.ok, true);
  const db = await getPaymentsMongoDb();

  t.after(async () => {
    await db.collection('pay_bookings').deleteMany({ brandId: BRAND_ID });
    await db.collection('pay_creator_bank_accounts').deleteMany({ creatorId: CREATOR_ID });
    await closePaymentsDb();
  });

  await t.test('1. Reconciliation recovers missing AUTO_RELEASE_HOLD timer for COMPLETED booking once', async () => {
    const b = await createBookingRequest({
      brandId: BRAND_ID,
      brandName: 'Brand M8C',
      creatorId: CREATOR_ID,
      creatorName: 'Creator M8C',
      itemKind: 'RATE_CARD_ITEM',
      itemKey: `rc_m8c_${Date.now()}`,
      rateCardItemId: `rc_m8c_${Date.now()}`,
      itemTitle: 'M8C Recovery Reel',
      pricingType: 'FIXED',
      selectedAddons: [],
      quantity: 1,
      deliveryDate: '2026-12-28',
      brief: 'M8 missed timer recovery test.',
      referenceLinks: [],
      assetIds: [],
      quoteSnapshot: sampleQuote,
      feeConfigVersion: 'cfg_2026_q4',
      rateCardItemVersion: 1,
    });

    await db.collection('pay_bookings').updateOne(
      { bookingId: b.bookingId },
      { $set: { status: 'COMPLETED', completedAt: new Date(), isOpen: false } }
    );
    await db.collection('pay_queue_jobs').deleteMany({ dedupKey: `timer:auto_release:${b.bookingId}` });

    const r1 = await runPaymentReconciliation();
    assert.ok(r1.recoveredTimersCount >= 1);

    const job = await db.collection('pay_queue_jobs').findOne({ dedupKey: `timer:auto_release:${b.bookingId}` });
    assert.ok(job);

    const r2 = await runPaymentReconciliation();
    assert.equal(r2.recoveredTimersCount, 0);
  });

  await t.test('2. Stale validation callback for replaced bank account v1 cannot verify replacement v2', async () => {
    const v1 = await addOrReplaceCreatorBankAccount({
      creatorId: CREATOR_ID,
      accountHolderName: 'Creator M8C',
      ifsc: 'HDFC0001234',
      accountNumber: '111122223333',
      validationStatus: 'PENDING',
      validationProvider: 'RAZORPAYX',
    });
    assert.equal(v1.version, 1);

    const v2 = await addOrReplaceCreatorBankAccount({
      creatorId: CREATOR_ID,
      accountHolderName: 'Creator M8C',
      ifsc: 'ICIC0005678',
      accountNumber: '444455556666',
      validationStatus: 'PENDING',
      validationProvider: 'RAZORPAYX',
    });
    assert.equal(v2.version, 2);

    const staleRes = await applyBankAccountValidationResult({
      creatorId: CREATOR_ID,
      bankAccountId: v1.bankAccountId,
      expectedVersion: 1,
      validationStatus: 'VERIFIED',
      validationProvider: 'RAZORPAYX',
      validationProviderRef: 'fav_stale_v1',
    });
    assert.equal(staleRes.applied, false);

    const wallet = await getCreatorWalletSummary(CREATOR_ID);
    assert.equal(wallet.bankAccount?.version, 2);
    assert.equal(wallet.bankAccount?.validationStatus, 'PENDING');
    assert.equal(wallet.bankAccount?.accountNumberMasked, '********6666');

    const freshRes = await applyBankAccountValidationResult({
      creatorId: CREATOR_ID,
      bankAccountId: v2.bankAccountId,
      expectedVersion: 2,
      validationStatus: 'VERIFIED',
      validationProvider: 'RAZORPAYX',
      validationProviderRef: 'fav_fresh_v2',
    });
    assert.equal(freshRes.applied, true);

    const walletAfter = await getCreatorWalletSummary(CREATOR_ID);
    assert.equal(walletAfter.bankAccount?.validationStatus, 'VERIFIED');
  });
});
