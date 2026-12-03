export const OFFERS_TABS = ['offers', 'ongoing', 'payments', 'history'] as const;
export type OffersTab = (typeof OFFERS_TABS)[number];

export const HISTORY_FILTERS = [
  'ALL',
  'SUCCESSFUL',
  'CANCELLED',
  'REJECTED',
  'EXPIRED',
  'REFUNDED',
] as const;
export type HistoryFilter = (typeof HISTORY_FILTERS)[number];

export interface WorkspaceClassificationInput {
  status: string;
  isFrozen?: boolean;
  paymentStatus?: string | null;
  holdOrSettlementStatus?: string | null;
  earningStatus?: string | null;
  refundStatus?: string | null;
}

/**
 * Deterministic 4-tab precedence:
 * 1. History: terminal states (CANCELLED, REJECTED, EXPIRED, REFUNDED, confirmed full refund, or COMPLETED when settled/paid out)
 * 2. Ongoing: frozen disputes or active funded production/delivery/review states
 * 3. Payments: SIGNED, PAYMENT_PENDING, CAPTURED_NO_ROUTE, VERIFICATION_PENDING, or COMPLETED awaiting settlement/payout
 * 4. Offers: REQUESTED, COUNTERED, ACCEPTED, AGREEMENT_PENDING (and safe fallback for unknown legacy states)
 */
export function classifyBookingTab(item: WorkspaceClassificationInput): OffersTab {
  const status = String(item.status || '').toUpperCase();
  const holdStatus = String(item.holdOrSettlementStatus || '').toUpperCase();
  const earningStatus = String(item.earningStatus || '').toUpperCase();
  const paymentStatus = String(item.paymentStatus || '').toUpperCase();
  const refundStatus = String(item.refundStatus || '').toUpperCase();

  if (
    status === 'CANCELLED' ||
    status === 'REJECTED' ||
    status === 'EXPIRED' ||
    status === 'REFUNDED' ||
    refundStatus === 'CONFIRMED'
  ) {
    return 'history';
  }

  const isSettledOrPaidOut =
    holdStatus === 'SETTLED_VIA_ROUTE' || earningStatus === 'PAID_OUT';
  if (status === 'COMPLETED') {
    return isSettledOrPaidOut ? 'history' : 'payments';
  }

  if (
    item.isFrozen === true ||
    status === 'FUNDS_SECURED' ||
    status === 'IN_PRODUCTION' ||
    status === 'SCRIPT_PENDING' ||
    status === 'DRAFT_SUBMITTED' ||
    status === 'REVISION_REQUESTED' ||
    status === 'DRAFT_APPROVED' ||
    status === 'LIVE_LINK_PENDING'
  ) {
    return 'ongoing';
  }

  if (
    status === 'SIGNED' ||
    status === 'PAYMENT_PENDING' ||
    holdStatus === 'CAPTURED_NO_ROUTE' ||
    paymentStatus === 'VERIFICATION_PENDING'
  ) {
    return 'payments';
  }

  return 'offers';
}

export function matchesHistoryFilter(
  item: WorkspaceClassificationInput,
  filter: HistoryFilter
): boolean {
  if (filter === 'ALL') return true;
  const status = String(item.status || '').toUpperCase();
  const refundStatus = String(item.refundStatus || '').toUpperCase();
  if (filter === 'REFUNDED') return status === 'REFUNDED' || refundStatus === 'CONFIRMED';
  if (filter === 'CANCELLED') return status === 'CANCELLED';
  if (filter === 'REJECTED') return status === 'REJECTED';
  if (filter === 'EXPIRED') return status === 'EXPIRED';
  if (filter === 'SUCCESSFUL') return status === 'COMPLETED' && refundStatus !== 'CONFIRMED';
  return true;
}

export function formatPaiseInr(paiseInput: string | number | bigint | null | undefined): string {
  if (paiseInput === null || paiseInput === undefined) return '₹0.00';
  let raw: bigint;
  try {
    raw = typeof paiseInput === 'bigint' ? paiseInput : BigInt(String(paiseInput));
  } catch {
    return '₹0.00';
  }
  const neg = raw < BigInt(0);
  const abs = neg ? -raw : raw;
  const rupees = abs / BigInt(100);
  const rem = abs % BigInt(100);
  const formatted = rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}₹${formatted}.${rem.toString().padStart(2, '0')}`;
}
