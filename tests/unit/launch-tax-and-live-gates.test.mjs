import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBookingQuote,
  computeFyTurnoverSummary,
  DEFAULT_FEE_CONFIG,
} from '../../packages/money/src/index.ts';
import { generatePaymentReceiptPdf } from '../../apps/web/src/lib/payments/receipt-pdf.ts';
import { loadPaymentsEnv } from '../../apps/web/src/lib/payments/env.ts';
import { resolveEffectiveFeeConfigForQuote } from '../../apps/web/src/lib/payments/fee-config-resolver.ts';
import { assertCheckoutAllowed } from '../../apps/web/src/lib/payments/checkout-gate.ts';

test('CA launch no-GST config produces 0 GST, keeps platform fees & creator net separate, and preserves historical 18% math when passed', () => {
  assert.equal(DEFAULT_FEE_CONFIG.version, 'cfg_2026_launch_no_gst');
  assert.equal(DEFAULT_FEE_CONFIG.gstBps, 0);
  assert.equal(DEFAULT_FEE_CONFIG.gstTcsBps, 0);
  assert.equal(DEFAULT_FEE_CONFIG.tdsBps, 0);

  const launchQuote = computeBookingQuote({
    basePricePaise: 200000n,
    addonsPaise: [],
    quantity: 1,
    brandFeeBps: DEFAULT_FEE_CONFIG.brandFeeBps,
    creatorFeeBps: DEFAULT_FEE_CONFIG.creatorFeeBps,
    gstBps: DEFAULT_FEE_CONFIG.gstBps,
    tdsBps: DEFAULT_FEE_CONFIG.tdsBps,
  });

  assert.equal(launchQuote.deliverableTotalPaise, 200000n);
  assert.equal(launchQuote.brandFeePaise, 10000n);
  assert.equal(launchQuote.gstPaise, 0n);
  assert.equal(launchQuote.brandTotalPayablePaise, 210000n);
  assert.equal(launchQuote.creatorFeePaise, 10000n);
  assert.equal(launchQuote.creatorNetPayoutPaise, 190000n);
  assert.equal(launchQuote.platformRevenuePaise, 20000n);

  // Historical quote with 18% GST remains intact when invoked with historical bps
  const historicalQuote = computeBookingQuote({
    basePricePaise: 200000n,
    addonsPaise: [],
    quantity: 1,
    brandFeeBps: 500,
    creatorFeeBps: 500,
    gstBps: 1800,
    tdsBps: 0,
  });
  assert.equal(historicalQuote.gstPaise, 37800n);
  assert.equal(historicalQuote.brandTotalPayablePaise, 247800n);
});

test('computeFyTurnoverSummary tracks gross collections, creator shares, and platform revenue separately and triggers threshold alert', () => {
  const below = computeFyTurnoverSummary(
    [
      {
        grossCollectionPaise: 210000n,
        creatorSharePaise: 190000n,
        platformRevenuePaise: 20000n,
      },
    ],
    100000n
  );
  assert.equal(below.grossCollectionsPaise, 210000n);
  assert.equal(below.creatorSharesPaise, 190000n);
  assert.equal(below.platformRevenuePaise, 20000n);
  assert.equal(below.alertTriggered, false);

  const above = computeFyTurnoverSummary(
    [
      {
        grossCollectionPaise: 1050000n,
        creatorSharePaise: 950000n,
        platformRevenuePaise: 100000n,
      },
    ],
    100000n
  );
  assert.equal(above.alertTriggered, true);
});

test('generatePaymentReceiptPdf preserves historical GST snapshot and formats launch no-GST receipt', async () => {
  const launch = await generatePaymentReceiptPdf({
    receiptNumber: 'RCPT-LAUNCH-001',
    bookingId: 'bkg_launch_1',
    brandName: 'Acme Studio',
    creatorName: 'Ananya Verma',
    itemTitle: '60s Dedicated Reel',
    amountPaise: 210000n,
    gstPaise: 0n,
    currency: 'INR',
    providerOrderId: 'order_test_launch_1',
    providerPaymentId: 'pay_test_launch_1',
    holdOrSettlementStatus: 'FUNDS_SECURED',
    capturedAtIso: '2026-12-18T09:00:00.000Z',
    isTestMode: true,
  });
  assert.ok(launch.pdfBuffer.length > 500);
  assert.equal(launch.pdfBuffer.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.equal(launch.sha256.length, 64);

  const historical = await generatePaymentReceiptPdf({
    receiptNumber: 'RCPT-HIST-001',
    bookingId: 'bkg_hist_1',
    brandName: 'Acme Studio',
    creatorName: 'Ananya Verma',
    itemTitle: 'Legacy Reel',
    amountPaise: 247800n,
    gstPaise: 37800n,
    currency: 'INR',
    providerOrderId: 'order_test_hist_1',
    providerPaymentId: 'pay_test_hist_1',
    holdOrSettlementStatus: 'CAPTURED_NO_ROUTE',
    capturedAtIso: '2026-12-10T09:00:00.000Z',
    isTestMode: true,
  });
  const historicalWithoutGstLine = await generatePaymentReceiptPdf({
    receiptNumber: 'RCPT-HIST-001',
    bookingId: 'bkg_hist_1',
    brandName: 'Acme Studio',
    creatorName: 'Ananya Verma',
    itemTitle: 'Legacy Reel',
    amountPaise: 247800n,
    gstPaise: 0n,
    currency: 'INR',
    providerOrderId: 'order_test_hist_1',
    providerPaymentId: 'pay_test_hist_1',
    holdOrSettlementStatus: 'CAPTURED_NO_ROUTE',
    capturedAtIso: '2026-12-10T09:00:00.000Z',
    isTestMode: true,
  });
  assert.ok(historical.pdfBuffer.length > 500);
  assert.equal(historical.pdfBuffer.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.notEqual(historical.sha256, historicalWithoutGstLine.sha256);
});

test('resolveEffectiveFeeConfigForQuote fails closed when config DB is unavailable in live/production mode', async () => {
  await assert.rejects(
    () =>
      resolveEffectiveFeeConfigForQuote({
        failClosed: true,
        fetchConfig: async () => {
          throw new Error('MongoNetworkError');
        },
      }),
    /Active fee configuration database is unavailable/
  );
  await assert.rejects(
    () =>
      resolveEffectiveFeeConfigForQuote({
        failClosed: true,
        fetchConfig: async () => null,
      }),
    /No active fee configuration found/
  );
});

test('assertCheckoutAllowed blocks public live checkout while allowing only explicitly authorized pilot', () => {
  const liveEnv = loadPaymentsEnv(
    {
      FEATURE_PAYMENTS: 'false',
      FEATURE_BOOKINGS: 'true',
      RAZORPAY_MODE: 'live',
      RAZORPAY_KEY_ID: 'rzp_live_123456',
      RAZORPAY_KEY_SECRET: 'secret_123',
      NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_live_123456',
      RAZORPAY_WEBHOOK_SECRET: 'whsec_123',
    },
    { hasLiveMoneyApprovalRecord: true }
  );

  // Public booking is blocked
  assert.throws(
    () =>
      assertCheckoutAllowed({
        env: liveEnv,
        dbFeatureEnabled: false,
        liveMoneyApproved: true,
        bookingId: 'bkg_public_1',
        brandId: 'brand_public',
        rawEnv: { PAYMENTS_LIVE_PILOT_BOOKING_ID: 'bkg_pilot_1' },
      }),
    /Public payment checkout is currently paused/
  );

  // Explicitly authorized pilot booking is allowed
  const pilot = assertCheckoutAllowed({
    env: liveEnv,
    dbFeatureEnabled: false,
    liveMoneyApproved: true,
    bookingId: 'bkg_pilot_1',
    brandId: 'brand_pilot',
    rawEnv: { PAYMENTS_LIVE_PILOT_BOOKING_ID: 'bkg_pilot_1' },
  });
  assert.equal(pilot.isInternalPilot, true);
});

test('loadPaymentsEnv blocks rzp_live_ without owner approval record and allows it only when approved', () => {
  assert.throws(
    () =>
      loadPaymentsEnv(
        {
          FEATURE_PAYMENTS: 'true',
          FEATURE_BOOKINGS: 'true',
          RAZORPAY_MODE: 'live',
          RAZORPAY_KEY_ID: 'rzp_live_123456',
          RAZORPAY_KEY_SECRET: 'secret_123',
          NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_live_123456',
          RAZORPAY_WEBHOOK_SECRET: 'whsec_123',
        },
        { hasLiveMoneyApprovalRecord: false }
      ),
    /requires an audited owner-approval record/
  );

  const approved = loadPaymentsEnv(
    {
      FEATURE_PAYMENTS: 'true',
      FEATURE_BOOKINGS: 'true',
      RAZORPAY_MODE: 'live',
      RAZORPAY_KEY_ID: 'rzp_live_123456',
      RAZORPAY_KEY_SECRET: 'secret_123',
      NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_live_123456',
      RAZORPAY_WEBHOOK_SECRET: 'whsec_123',
    },
    { hasLiveMoneyApprovalRecord: true }
  );
  assert.equal(approved.isLiveKey, true);
  assert.equal(approved.razorpayMode, 'live');
});
