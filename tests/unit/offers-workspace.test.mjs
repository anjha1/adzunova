import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBookingTab,
  formatPaiseInr,
  matchesHistoryFilter,
} from '../../apps/web/src/lib/bookings/offers-workspace';
import { extractQuotePaise } from '../../packages/payments-db/src/payments';

test('Offers Workspace: 4-tab classification, history filters, INR formatting & Creator ₹1,900 vs ₹2,000 reconciliation', () => {
  // 1. Offers tab
  assert.equal(classifyBookingTab({ status: 'REQUESTED' }), 'offers');
  assert.equal(classifyBookingTab({ status: 'COUNTERED' }), 'offers');
  assert.equal(classifyBookingTab({ status: 'ACCEPTED' }), 'offers');
  assert.equal(classifyBookingTab({ status: 'AGREEMENT_PENDING' }), 'offers');
  assert.equal(classifyBookingTab({ status: 'UNKNOWN_LEGACY_STATE' }), 'offers');

  // 2. Payments tab
  assert.equal(classifyBookingTab({ status: 'SIGNED' }), 'payments');
  assert.equal(classifyBookingTab({ status: 'PAYMENT_PENDING' }), 'payments');
  assert.equal(
    classifyBookingTab({ status: 'PAYMENT_PENDING', holdOrSettlementStatus: 'CAPTURED_NO_ROUTE' }),
    'payments'
  );
  assert.equal(
    classifyBookingTab({ status: 'PAYMENT_PENDING', paymentStatus: 'VERIFICATION_PENDING' }),
    'payments'
  );
  // Completed delivery with money still pending remains in Payments!
  assert.equal(
    classifyBookingTab({ status: 'COMPLETED', holdOrSettlementStatus: 'ROUTE_HELD' }),
    'payments'
  );

  // 3. Ongoing tab
  assert.equal(classifyBookingTab({ status: 'FUNDS_SECURED' }), 'ongoing');
  assert.equal(classifyBookingTab({ status: 'DRAFT_SUBMITTED' }), 'ongoing');
  assert.equal(classifyBookingTab({ status: 'REVISION_REQUESTED' }), 'ongoing');
  assert.equal(classifyBookingTab({ status: 'SIGNED', isFrozen: true }), 'ongoing');

  // 4. History tab & sub-filters
  assert.equal(
    classifyBookingTab({ status: 'COMPLETED', holdOrSettlementStatus: 'SETTLED_VIA_ROUTE' }),
    'history'
  );
  assert.equal(classifyBookingTab({ status: 'CANCELLED' }), 'history');
  assert.equal(classifyBookingTab({ status: 'REJECTED' }), 'history');
  assert.equal(classifyBookingTab({ status: 'EXPIRED' }), 'history');
  assert.equal(
    classifyBookingTab({ status: 'COMPLETED', refundStatus: 'CONFIRMED' }),
    'history'
  );

  assert.equal(matchesHistoryFilter({ status: 'CANCELLED' }, 'CANCELLED'), true);
  assert.equal(matchesHistoryFilter({ status: 'CANCELLED' }, 'SUCCESSFUL'), false);
  assert.equal(matchesHistoryFilter({ status: 'COMPLETED', refundStatus: 'CONFIRMED' }, 'REFUNDED'), true);
  assert.equal(matchesHistoryFilter({ status: 'COMPLETED', refundStatus: 'CONFIRMED' }, 'SUCCESSFUL'), false);

  // 5. Consistent 2-decimal INR formatting
  assert.equal(formatPaiseInr('190000'), '₹1,900.00');
  assert.equal(formatPaiseInr('322140'), '₹3,221.40');
  assert.equal(formatPaiseInr('247800'), '₹2,478.00');

  // 6. Creator ₹1,900 vs ₹2,000 discrepancy reconciled
  const q = extractQuotePaise({
    breakdown: {
      basePrice: 2000,
      addonsTotal: 0,
      brandFeeAmount: 100,
      gstAmount: 378,
      totalBrandPayable: 2478,
      creatorFeeAmount: 100,
      creatorNetPayout: 1900,
    },
  });
  assert.equal(q.totalBrandPayablePaise.toString(), '247800');
  assert.equal(q.escrowHeldPaise.toString(), '200000'); // Deliverable Gross held in escrow
  assert.equal(q.creatorFeePaise.toString(), '10000'); // 5% Creator Fee
  assert.equal(q.creatorNetPayoutPaise.toString(), '190000'); // Net Payout before TDS
});
