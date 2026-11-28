import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  getPaymentsMongoDb,
  closePaymentsDb,
  createBookingRequest,
  postLedgerEntry,
  verifyLedgerInvariants,
  upsertCreatorPanKyc,
  addOrReplaceCreatorBankAccount,
  evaluateAndReleaseBookingEarning,
  getCreatorWalletSummary,
  requestCreatorWithdrawal,
  markWithdrawalSubmittedOrTimeout,
  processPayoutWebhook,
} from '../../packages/payments-db/src/index.ts';

function hasMongoUri() {
  return Boolean(process.env.MONGODB_URI && !process.env.MONGODB_URI.includes('USER:PASSWORD'));
}

test.after(async () => {
  await closePaymentsDb();
});

async function seedM8Booking(opts) {
  const created = await createBookingRequest({
    brandId: opts.brandId,
    brandName: 'M8 Brand',
    creatorId: opts.creatorId,
    creatorName: 'M8 Creator',
    creatorSlug: 'm8-creator',
    itemKind: 'RATE_CARD_ITEM',
    itemKey: 'rc_m8',
    rateCardItemId: 'rc_m8',
    itemTitle: `M8 ${opts.deliverableType}`,
    pricingType: 'FIXED',
    selectedAddons: [],
    quantity: 1,
    deliveryDate: '2026-12-20',
    brief: 'M8 integration test brief for wallet release and payout.',
    referenceLinks: [],
    assetIds: [],
    quoteSnapshot: {
      configVersion: 'cfg_2026_q4',
      currency: 'INR',
      totalBrandPayable: 12390,
      deliverableType: opts.deliverableType,
      platform: 'YOUTUBE',
      contentFormat: 'SHORT',
      publishOnMyChannel: opts.publishOnMyChannel,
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
    },
    feeConfigVersion: 'cfg_2026_q4',
    rateCardItemVersion: 1,
  });

  const db = await getPaymentsMongoDb();
  const completedAt = opts.completedAt ?? new Date(Date.now() - 200 * 3600_000);
  await db.collection('pay_bookings').updateOne(
    { bookingId: created.bookingId },
    {
      $set: {
        status: opts.status,
        completedAt,
        isFrozen: Boolean(opts.isFrozen),
        freezeReason: opts.isFrozen ? 'Dispute open' : null,
        isOpen: false,
      },
    }
  );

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
    receiptNumber: `RCPT-M8-${Date.now()}`,
    expiresAt: new Date(Date.now() + 3600_000),
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  await postLedgerEntry({
    idempotencyKey: `m8_seed_escrow:${created.bookingId}`,
    bookingId: created.bookingId,
    eventType: 'PAYMENT_CAPTURED_TO_ESCROW',
    actorId: 'test_seed',
    actorRole: 'SYSTEM',
    reason: 'Seed escrow for M8 release test',
    lines: [
      {
        accountCode: 'BRAND_PAYMENT_CLEARING',
        ownerType: 'PLATFORM',
        ownerId: 'platform',
        direction: 'DEBIT',
        amountPaise: 1239000n,
      },
      {
        accountCode: 'ESCROW_HELD',
        ownerType: 'BRAND',
        ownerId: opts.brandId,
        direction: 'CREDIT',
        amountPaise: 1239000n,
      },
    ],
  });

  return created.bookingId;
}

test('M8 Release Gates: CAPTURED_NO_ROUTE, frozen dispute, hold period, live-link & Route double-pay prevention', async (t) => {
  if (!hasMongoUri()) {
    t.skip('MONGODB_URI not configured');
    return;
  }

  const brandId = `brand_m8_${Date.now()}`;
  const creatorId = `creator_m8_${Date.now()}`;

  // 1. CAPTURED_NO_ROUTE blocked
  const noRouteId = await seedM8Booking({
    brandId,
    creatorId,
    status: 'COMPLETED',
    deliverableType: 'AD_CREATIVE',
    publishOnMyChannel: false,
    holdOrSettlementStatus: 'CAPTURED_NO_ROUTE',
  });
  const resNoRoute = await evaluateAndReleaseBookingEarning({ bookingId: noRouteId, actorId: 'sys' });
  assert.equal(resNoRoute.eligible, false);
  assert.equal(resNoRoute.status, 'BLOCKED');

  // 2. Creator-published without verified live link blocked
  const noLinkId = await seedM8Booking({
    brandId,
    creatorId,
    status: 'COMPLETED',
    deliverableType: 'DEDICATED_VIDEO',
    publishOnMyChannel: true,
    holdOrSettlementStatus: 'ROUTE_HELD',
  });
  const resNoLink = await evaluateAndReleaseBookingEarning({ bookingId: noLinkId, actorId: 'sys' });
  assert.equal(resNoLink.eligible, false);
  assert.equal(resNoLink.status, 'BLOCKED');

  // 3. Frozen dispute blocked
  const frozenId = await seedM8Booking({
    brandId,
    creatorId,
    status: 'COMPLETED',
    deliverableType: 'AD_CREATIVE',
    publishOnMyChannel: false,
    holdOrSettlementStatus: 'ROUTE_HELD',
    isFrozen: true,
  });
  const resFrozen = await evaluateAndReleaseBookingEarning({ bookingId: frozenId, actorId: 'sys' });
  assert.equal(resFrozen.eligible, false);
  assert.equal(resFrozen.status, 'FROZEN');

  // 4. Route-settled booking never also releases to RazorpayX wallet
  const routeSettledId = await seedM8Booking({
    brandId,
    creatorId,
    status: 'COMPLETED',
    deliverableType: 'AD_CREATIVE',
    publishOnMyChannel: false,
    holdOrSettlementStatus: 'SETTLED_VIA_ROUTE',
  });
  const resRoute = await evaluateAndReleaseBookingEarning({ bookingId: routeSettledId, actorId: 'sys' });
  assert.equal(resRoute.status, 'SETTLED_VIA_ROUTE');

  // 5. Hold period active -> PENDING_HOLD; after hold -> RELEASED_TO_WALLET
  const adId = await seedM8Booking({
    brandId,
    creatorId,
    status: 'COMPLETED',
    deliverableType: 'AD_CREATIVE',
    publishOnMyChannel: false,
    holdOrSettlementStatus: 'ROUTE_HELD',
    completedAt: new Date(),
  });
  const resHold = await evaluateAndReleaseBookingEarning({
    bookingId: adId,
    actorId: 'sys',
    holdPeriodHours: 168,
  });
  assert.equal(resHold.status, 'PENDING_HOLD');

  const future = new Date(Date.now() + 170 * 3600_000);
  const resReleased = await evaluateAndReleaseBookingEarning({
    bookingId: adId,
    actorId: 'sys',
    holdPeriodHours: 168,
    nowOverride: future,
  });
  assert.equal(resReleased.eligible, true);
  assert.equal(resReleased.status, 'RELEASED_TO_WALLET');
});

test('M8 KYC, Cooling-Off, Concurrent Withdrawals, Timeout Recon & Terminal Failure Reversal', async (t) => {
  if (!hasMongoUri()) {
    t.skip('MONGODB_URI not configured');
    return;
  }

  const brandId = `brand_m8_w_${Date.now()}`;
  const creatorId = `creator_m8_w_${Date.now()}`;
  const otherCreatorId = `creator_m8_other_${Date.now()}`;

  const bookingId = await seedM8Booking({
    brandId,
    creatorId,
    status: 'COMPLETED',
    deliverableType: 'AD_CREATIVE',
    publishOnMyChannel: false,
    holdOrSettlementStatus: 'ROUTE_HELD',
  });
  await evaluateAndReleaseBookingEarning({ bookingId, actorId: 'sys' });

  // 1. PAN KYC & Bank Verification (masked, separate states)
  const kyc = await upsertCreatorPanKyc({
    creatorId,
    pan: 'ABCDE1234F',
    panStatus: 'VERIFIED',
    provider: 'TEST_ADAPTER',
    providerRef: 'pan_ref_1',
  });
  assert.equal(kyc.panMasked, 'ABCDE****F');

  const acctNum = `${Date.now()}1234`;
  const bank1 = await addOrReplaceCreatorBankAccount({
    creatorId,
    accountHolderName: 'M8 Creator',
    ifsc: 'HDFC0001234',
    accountNumber: acctNum,
    validationStatus: 'VERIFIED',
    validationProvider: 'TEST_ADAPTER',
    validationProviderRef: 'fav_1',
    coolingOffHours: 24,
  });
  assert.equal(bank1.coolingOffActive, true);

  // Duplicate bank account across creators rejected
  await assert.rejects(
    () =>
      addOrReplaceCreatorBankAccount({
        creatorId: otherCreatorId,
        accountHolderName: 'Other',
        ifsc: 'HDFC0001234',
        accountNumber: acctNum,
        validationStatus: 'VERIFIED',
        validationProvider: 'TEST_ADAPTER',
      }),
    (err) => err?.status === 409 && err?.code === 'BANK_ACCOUNT_ALREADY_LINKED'
  );

  // Withdrawal blocked during cooling-off
  await assert.rejects(
    () =>
      requestCreatorWithdrawal({
        creatorId,
        amountPaise: 600000n,
        idempotencyKey: `wd_cool_${Date.now()}`,
        stepUpVerifiedAt: new Date(),
      }),
    (err) => err?.status === 409 && err?.code === 'BANK_COOLING_OFF_ACTIVE'
  );

  // 2. After cooling-off: concurrent withdrawals for 600,000 paise (available = 950,000) -> only 1 succeeds!
  const afterCooling = new Date(Date.now() + 25 * 3600_000);
  const [w1, w2] = await Promise.allSettled([
    requestCreatorWithdrawal({
      creatorId,
      amountPaise: 600000n,
      idempotencyKey: `wd_c1_${Date.now()}`,
      stepUpVerifiedAt: afterCooling,
      provider: 'TEST_ADAPTER',
      nowOverride: afterCooling,
    }),
    requestCreatorWithdrawal({
      creatorId,
      amountPaise: 600000n,
      idempotencyKey: `wd_c2_${Date.now()}`,
      stepUpVerifiedAt: afterCooling,
      provider: 'TEST_ADAPTER',
      nowOverride: afterCooling,
    }),
  ]);
  const fulfilled = [w1, w2].filter((r) => r.status === 'fulfilled');
  const rejected = [w1, w2].filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);

  const wd = fulfilled[0].value.withdrawal;

  // 3. Timeout creates RECONCILE_REQUIRED + recon item
  const timeoutRes = await markWithdrawalSubmittedOrTimeout({
    withdrawalId: wd.withdrawalId,
    outcome: 'TIMEOUT_UNKNOWN',
    provider: 'TEST_ADAPTER',
  });
  assert.equal(timeoutRes.status, 'RECONCILE_REQUIRED');
  assert.ok(timeoutRes.reconId);

  // 4. Terminal failure webhook restores reserved funds exactly once; duplicate webhook ignored
  const failWebhook = await processPayoutWebhook({
    eventId: `evt_fail_${wd.withdrawalId}`,
    provider: 'RAZORPAYX',
    eventType: 'payout.failed',
    withdrawalId: wd.withdrawalId,
    payoutId: 'pout_test_fail',
    amountPaise: 600000n,
    failureReason: 'Beneficiary bank rejected',
    payloadHash: 'h1',
  });
  assert.equal(failWebhook.outcome, 'PROCESSED');
  assert.equal(failWebhook.withdrawalStatus, 'FAILED');

  const dupWebhook = await processPayoutWebhook({
    eventId: `evt_fail_${wd.withdrawalId}`,
    provider: 'RAZORPAYX',
    eventType: 'payout.failed',
    withdrawalId: wd.withdrawalId,
    payoutId: 'pout_test_fail',
    amountPaise: 600000n,
    payloadHash: 'h1',
  });
  assert.equal(dupWebhook.outcome, 'DUPLICATE_IGNORED');

  // Available balance restored to 950,000 paise
  const summary = await getCreatorWalletSummary(creatorId, afterCooling);
  assert.equal(summary.availablePaise, '950000');
  assert.equal(summary.withdrawalPendingPaise, '0');

  const inv = await verifyLedgerInvariants();
  assert.equal(inv.ok, true);
});
