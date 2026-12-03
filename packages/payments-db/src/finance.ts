import { getPaymentsMongoDb } from './client';
import { evaluateAgreementCheckoutReadiness, extractQuotePaise } from './payments';

function fromBsonInt64(val: unknown): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') return BigInt(Math.trunc(val));
  if (
    val &&
    typeof val === 'object' &&
    'toBigInt' in val &&
    typeof (val as { toBigInt: () => bigint }).toBigInt === 'function'
  ) {
    return (val as { toBigInt: () => bigint }).toBigInt();
  }
  return BigInt(String(val ?? 0));
}

export type FinanceMode = 'TEST' | 'LIVE';

export interface FinanceEventItem {
  type: 'PAYMENT' | 'HOLD' | 'RELEASE' | 'SETTLEMENT' | 'REFUND';
  label: string;
  status: string;
  amountPaise: string;
  timestamp: string;
  ref?: string | null;
}

export interface BrandFinanceTransaction {
  bookingId: string;
  itemTitle: string;
  creatorName: string;
  bookingStatus: string;
  paymentStatus: string;
  holdOrSettlementStatus: string;
  mode: FinanceMode;
  authorizedTotalPaise: string;
  capturedAmountPaise: string;
  deliverablePaise: string;
  brandFeePaise: string;
  gstPaise: string;
  refundedPaise: string;
  receiptNumber: string | null;
  receiptPdfReady: boolean;
  taxInvoiceStatus: 'NOT_CONFIGURED';
  taxInvoiceReason: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  createdAt: string;
  events: FinanceEventItem[];
}

export interface CreatorFinanceTransaction {
  bookingId: string;
  itemTitle: string;
  brandName: string;
  bookingStatus: string;
  paymentStatus: string;
  holdOrSettlementStatus: string;
  earningStatus: string;
  mode: FinanceMode;
  brandPaidPaise: string;
  deliverablePaise: string;
  creatorFeePaise: string;
  tdsPaise: string;
  creatorNetPaise: string;
  receiptNumber: string | null;
  receiptPdfReady: boolean;
  taxInvoiceStatus: 'NOT_CONFIGURED';
  taxInvoiceReason: string;
  createdAt: string;
  events: FinanceEventItem[];
}

export interface FinanceQueryFilters {
  mode?: 'TEST' | 'LIVE' | 'ALL';
  status?: string;
  search?: string;
  fromDate?: string;
  toDate?: string;
  page?: number;
  pageSize?: number;
}

const TAX_INVOICE_UNAVAILABLE_REASON =
  'Tax invoice unavailable: pending CA-approved GST/SAC tax configuration and invoice numbering.';

function parseQuoteBreakdown(quoteSnapshotJson: unknown): {
  totalBrandPayablePaise: bigint;
  deliverablePaise: bigint;
  brandFeePaise: bigint;
  gstPaise: bigint;
  creatorFeePaise: bigint;
  creatorNetPaise: bigint;
} {
  const snap = quoteSnapshotJson
    ? (() => {
        try {
          return JSON.parse(String(quoteSnapshotJson)) as Record<string, unknown>;
        } catch {
          return {};
        }
      })()
    : {};
  const { totalBrandPayablePaise, escrowHeldPaise } = extractQuotePaise(snap);
  const b = (snap.breakdown as Record<string, unknown> | undefined) ?? snap;
  const toPaise = (rupeesVal: unknown, paiseVal: unknown): bigint => {
    if (paiseVal !== undefined && paiseVal !== null) return BigInt(String(paiseVal));
    if (typeof rupeesVal === 'number' && Number.isFinite(rupeesVal)) {
      return BigInt(Math.round(rupeesVal * 100));
    }
    return BigInt(0);
  };
  const basePaise = toPaise(b.basePrice, b.basePricePaise);
  const addonsPaise = toPaise(b.addonsTotal, b.addonsTotalPaise);
  const deliverablePaise = basePaise + addonsPaise > BigInt(0) ? basePaise + addonsPaise : escrowHeldPaise;
  const brandFeePaise = toPaise(b.brandFeeAmount, b.brandFeePaise);
  const gstPaise = toPaise(b.gstAmount, b.gstPaise);
  const creatorFeePaise = toPaise(b.creatorFeeAmount, b.creatorFeePaise);
  const creatorNetFromBreakdown = toPaise(b.creatorNetPayout, b.creatorNetPaise);
  const creatorNetPaise =
    creatorNetFromBreakdown > BigInt(0)
      ? creatorNetFromBreakdown
      : deliverablePaise - creatorFeePaise;

  return {
    totalBrandPayablePaise,
    deliverablePaise,
    brandFeePaise,
    gstPaise,
    creatorFeePaise,
    creatorNetPaise,
  };
}

function inferAttemptMode(attempt: Record<string, unknown> | undefined): FinanceMode {
  if (!attempt) return 'TEST';
  if (attempt.providerMode === 'live' || attempt.isLive === true) return 'LIVE';
  return 'TEST';
}

function matchesFilters(
  item: {
    mode: FinanceMode;
    paymentStatus: string;
    bookingStatus: string;
    holdOrSettlementStatus: string;
    bookingId: string;
    itemTitle: string;
    counterparty: string;
    receiptNumber: string | null;
    createdAt: string;
  },
  filters: FinanceQueryFilters
): boolean {
  if (filters.mode && filters.mode !== 'ALL' && item.mode !== filters.mode) return false;
  if (filters.status && filters.status !== 'ALL') {
    const target = filters.status.toUpperCase();
    if (
      item.paymentStatus !== target &&
      item.bookingStatus !== target &&
      item.holdOrSettlementStatus !== target
    ) {
      return false;
    }
  }
  if (filters.search?.trim()) {
    const q = filters.search.trim().toLowerCase();
    const hay = `${item.bookingId} ${item.itemTitle} ${item.counterparty} ${item.receiptNumber ?? ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (filters.fromDate) {
    const fromMs = Date.parse(filters.fromDate);
    if (Number.isFinite(fromMs) && Date.parse(item.createdAt) < fromMs) return false;
  }
  if (filters.toDate) {
    const toMs = Date.parse(filters.toDate);
    if (Number.isFinite(toMs) && Date.parse(item.createdAt) > toMs + 86_400_000) return false;
  }
  return true;
}

export async function getBrandFinanceData(
  brandId: string,
  filters: FinanceQueryFilters = {}
): Promise<{
  mode: 'TEST' | 'LIVE' | 'ALL';
  summary: {
    totalPaidPaise: string;
    pendingPaymentsPaise: string;
    fundsOnHoldPaise: string;
    capturedWithoutHoldPaise: string;
    refundsReceivedPaise: string;
  };
  transactions: BrandFinanceTransaction[];
  totalCount: number;
  page: number;
  pageSize: number;
}> {
  const db = await getPaymentsMongoDb();
  const [bookings, attempts, transfers, refunds] = await Promise.all([
    db.collection('pay_bookings').find({ brandId }).sort({ createdAt: -1 }).toArray(),
    db.collection('pay_payment_attempts').find({ brandId }).sort({ createdAt: -1 }).toArray(),
    db.collection('pay_route_transfers').find({}).toArray(),
    db.collection('pay_refunds').find({ brandId }).toArray(),
  ]);

  const attemptByBooking = new Map<string, Record<string, unknown>>();
  for (const a of attempts) {
    const bId = String(a.bookingId);
    const existing = attemptByBooking.get(bId);
    if (!existing || (a.status === 'CAPTURED' && existing.status !== 'CAPTURED')) {
      attemptByBooking.set(bId, a as Record<string, unknown>);
    }
  }

  const transferByBooking = new Map<string, Record<string, unknown>>();
  for (const t of transfers) {
    transferByBooking.set(String(t.bookingId), t as Record<string, unknown>);
  }

  const refundsByBooking = new Map<string, Array<Record<string, unknown>>>();
  for (const r of refunds) {
    const bId = String(r.bookingId);
    const list = refundsByBooking.get(bId) ?? [];
    list.push(r as Record<string, unknown>);
    refundsByBooking.set(bId, list);
  }

  const selectedMode = filters.mode ?? 'TEST';
  let totalPaidPaise = BigInt(0);
  let pendingPaymentsPaise = BigInt(0);
  let fundsOnHoldPaise = BigInt(0);
  let capturedWithoutHoldPaise = BigInt(0);
  let refundsReceivedPaise = BigInt(0);

  const allRows: BrandFinanceTransaction[] = [];

  for (const b of bookings) {
    const bookingId = String(b.bookingId);
    const bookingStatus = String(b.status);
    const att = attemptByBooking.get(bookingId);
    const trf = transferByBooking.get(bookingId);
    const bRefunds = refundsByBooking.get(bookingId) ?? [];
    const mode = inferAttemptMode(att);
    const quote = parseQuoteBreakdown(b.quoteSnapshotJson);

    const paymentStatus = att ? String(att.status) : bookingStatus === 'SIGNED' ? 'UNPAID' : bookingStatus;
    const holdOrSettlementStatus = att ? String(att.holdOrSettlementStatus || 'NONE') : 'NONE';
    const capturedAmountPaise = att && att.status === 'CAPTURED' ? fromBsonInt64(att.amountPaise) : BigInt(0);
    const refundedPaise = bRefunds
      .filter((r) => r.status === 'CONFIRMED')
      .reduce((sum, r) => sum + fromBsonInt64(r.amountPaise), BigInt(0));

    if (selectedMode === 'ALL' || mode === selectedMode) {
      if (capturedAmountPaise > BigInt(0)) {
        totalPaidPaise += capturedAmountPaise;
        if (holdOrSettlementStatus === 'ROUTE_HELD') {
          fundsOnHoldPaise += capturedAmountPaise;
        } else if (holdOrSettlementStatus === 'CAPTURED_NO_ROUTE') {
          capturedWithoutHoldPaise += capturedAmountPaise;
        }
      } else if (bookingStatus === 'SIGNED' || bookingStatus === 'PAYMENT_PENDING') {
        pendingPaymentsPaise += quote.totalBrandPayablePaise;
      }
      refundsReceivedPaise += refundedPaise;
    }

    const events: FinanceEventItem[] = [];
    if (att) {
      events.push({
        type: 'PAYMENT',
        label: `Razorpay Order / Payment (${String(att.status)})`,
        status: String(att.status),
        amountPaise: fromBsonInt64(att.amountPaise).toString(),
        timestamp: new Date((att.capturedAt || att.updatedAt || att.createdAt) as Date | string).toISOString(),
        ref: att.providerPaymentId ? String(att.providerPaymentId) : att.providerOrderId ? String(att.providerOrderId) : null,
      });
    }
    if (trf) {
      events.push({
        type: 'HOLD',
        label: trf.onHold ? 'Route Escrow Hold Created' : 'Route Transfer Created',
        status: String(trf.status || 'pending'),
        amountPaise: fromBsonInt64(trf.amountPaise ?? trf.transferAmountPaise ?? 0).toString(),
        timestamp: new Date((trf.createdAt) as Date | string).toISOString(),
        ref: trf.transferId ? String(trf.transferId) : null,
      });
      if (trf.releaseStatus === 'RELEASE_REQUESTED' || trf.settlementStatus === 'SETTLED') {
        events.push({
          type: trf.settlementStatus === 'SETTLED' ? 'SETTLEMENT' : 'RELEASE',
          label: trf.settlementStatus === 'SETTLED' ? 'Route Settlement Confirmed' : 'Route Hold Release Requested',
          status: String(trf.settlementStatus || trf.releaseStatus),
          amountPaise: fromBsonInt64(trf.amountPaise ?? trf.transferAmountPaise ?? 0).toString(),
          timestamp: new Date((trf.updatedAt || trf.createdAt) as Date | string).toISOString(),
          ref: trf.transferId ? String(trf.transferId) : null,
        });
      }
    }
    for (const r of bRefunds) {
      events.push({
        type: 'REFUND',
        label: `Refund (${String(r.status)})`,
        status: String(r.status),
        amountPaise: fromBsonInt64(r.amountPaise).toString(),
        timestamp: new Date((r.updatedAt || r.createdAt) as Date | string).toISOString(),
        ref: r.providerRefundId ? String(r.providerRefundId) : String(r.refundId),
      });
    }

    const row: BrandFinanceTransaction = {
      bookingId,
      itemTitle: String(b.itemTitle || 'Collaboration'),
      creatorName: String(b.creatorName || 'Creator'),
      bookingStatus,
      paymentStatus,
      holdOrSettlementStatus,
      mode,
      authorizedTotalPaise: quote.totalBrandPayablePaise.toString(),
      capturedAmountPaise: capturedAmountPaise.toString(),
      deliverablePaise: quote.deliverablePaise.toString(),
      brandFeePaise: quote.brandFeePaise.toString(),
      gstPaise: quote.gstPaise.toString(),
      refundedPaise: refundedPaise.toString(),
      receiptNumber: att?.receiptNumber ? String(att.receiptNumber) : null,
      receiptPdfReady: Boolean(att?.status === 'CAPTURED' && att?.receiptNumber),
      taxInvoiceStatus: 'NOT_CONFIGURED',
      taxInvoiceReason: TAX_INVOICE_UNAVAILABLE_REASON,
      providerOrderId: att?.providerOrderId ? String(att.providerOrderId) : null,
      providerPaymentId: att?.providerPaymentId ? String(att.providerPaymentId) : null,
      createdAt: new Date(b.createdAt as Date | string).toISOString(),
      events,
    };

    if (
      matchesFilters(
        {
          mode: row.mode,
          paymentStatus: row.paymentStatus,
          bookingStatus: row.bookingStatus,
          holdOrSettlementStatus: row.holdOrSettlementStatus,
          bookingId: row.bookingId,
          itemTitle: row.itemTitle,
          counterparty: row.creatorName,
          receiptNumber: row.receiptNumber,
          createdAt: row.createdAt,
        },
        { ...filters, mode: selectedMode }
      )
    ) {
      allRows.push(row);
    }
  }

  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, filters.pageSize ?? 20));
  const paged = allRows.slice((page - 1) * pageSize, page * pageSize);

  return {
    mode: selectedMode,
    summary: {
      totalPaidPaise: totalPaidPaise.toString(),
      pendingPaymentsPaise: pendingPaymentsPaise.toString(),
      fundsOnHoldPaise: fundsOnHoldPaise.toString(),
      capturedWithoutHoldPaise: capturedWithoutHoldPaise.toString(),
      refundsReceivedPaise: refundsReceivedPaise.toString(),
    },
    transactions: paged,
    totalCount: allRows.length,
    page,
    pageSize,
  };
}

export async function getCreatorFinanceData(
  creatorId: string,
  filters: FinanceQueryFilters = {}
): Promise<{
  mode: 'TEST' | 'LIVE' | 'ALL';
  summary: {
    grossEarningsPaise: string;
    platformFeesDeductedPaise: string;
    tdsDeductedPaise: string;
    netEarningsPaise: string;
    fundsOnHoldPaise: string;
    capturedWithoutHoldPaise: string;
    availableForPayoutPaise: string;
    paidOutPaise: string;
  };
  transactions: CreatorFinanceTransaction[];
  totalCount: number;
  page: number;
  pageSize: number;
}> {
  const db = await getPaymentsMongoDb();
  const [bookings, attempts, earnings, withdrawals, transfers] = await Promise.all([
    db.collection('pay_bookings').find({ creatorId }).sort({ createdAt: -1 }).toArray(),
    db.collection('pay_payment_attempts').find({ creatorId }).sort({ createdAt: -1 }).toArray(),
    db.collection('pay_creator_earnings').find({ creatorId }).toArray(),
    db.collection('pay_withdrawals').find({ creatorId }).toArray(),
    db.collection('pay_route_transfers').find({}).toArray(),
  ]);

  const attemptByBooking = new Map<string, Record<string, unknown>>();
  for (const a of attempts) {
    const bId = String(a.bookingId);
    const existing = attemptByBooking.get(bId);
    if (!existing || (a.status === 'CAPTURED' && existing.status !== 'CAPTURED')) {
      attemptByBooking.set(bId, a as Record<string, unknown>);
    }
  }

  const earningByBooking = new Map<string, Record<string, unknown>>();
  for (const e of earnings) {
    earningByBooking.set(String(e.bookingId), e as Record<string, unknown>);
  }

  const transferByBooking = new Map<string, Record<string, unknown>>();
  for (const t of transfers) {
    transferByBooking.set(String(t.bookingId), t as Record<string, unknown>);
  }

  const selectedMode = filters.mode ?? 'TEST';
  let grossEarningsPaise = BigInt(0);
  let platformFeesDeductedPaise = BigInt(0);
  let tdsDeductedPaise = BigInt(0);
  let fundsOnHoldPaise = BigInt(0);
  let capturedWithoutHoldPaise = BigInt(0);
  let availableForPayoutPaise = BigInt(0);
  let paidOutPaise = BigInt(0);

  for (const w of withdrawals) {
    if (w.status === 'PROCESSED') {
      paidOutPaise += fromBsonInt64(w.amountPaise);
    }
  }

  const allRows: CreatorFinanceTransaction[] = [];

  for (const b of bookings) {
    const bookingId = String(b.bookingId);
    const bookingStatus = String(b.status);
    const att = attemptByBooking.get(bookingId);
    const earn = earningByBooking.get(bookingId);
    const trf = transferByBooking.get(bookingId);
    const mode = inferAttemptMode(att);
    const quote = parseQuoteBreakdown(b.quoteSnapshotJson);

    const paymentStatus = att ? String(att.status) : bookingStatus === 'SIGNED' ? 'UNPAID' : bookingStatus;
    const holdOrSettlementStatus = att ? String(att.holdOrSettlementStatus || 'NONE') : 'NONE';
    const earningStatus = earn ? String(earn.status) : holdOrSettlementStatus;
    const tdsPaise = earn ? fromBsonInt64(earn.tdsWithheldPaise ?? 0) : BigInt(0);
    const captured = att?.status === 'CAPTURED';

    if (selectedMode === 'ALL' || mode === selectedMode) {
      if (captured) {
        grossEarningsPaise += quote.deliverablePaise;
        platformFeesDeductedPaise += quote.creatorFeePaise;
        tdsDeductedPaise += tdsPaise;
        if (holdOrSettlementStatus === 'CAPTURED_NO_ROUTE') {
          capturedWithoutHoldPaise += quote.creatorNetPaise;
        } else if (earningStatus === 'AVAILABLE') {
          availableForPayoutPaise += fromBsonInt64(earn?.netPayablePaise ?? quote.creatorNetPaise);
        } else if (holdOrSettlementStatus === 'SETTLED_VIA_ROUTE') {
          paidOutPaise += quote.creatorNetPaise;
        } else if (holdOrSettlementStatus === 'ROUTE_HELD' || earningStatus === 'HELD') {
          fundsOnHoldPaise += quote.creatorNetPaise;
        }
      }
    }

    const events: FinanceEventItem[] = [];
    if (att) {
      events.push({
        type: 'PAYMENT',
        label: `Brand Payment (${String(att.status)})`,
        status: String(att.status),
        amountPaise: fromBsonInt64(att.amountPaise).toString(),
        timestamp: new Date((att.capturedAt || att.updatedAt || att.createdAt) as Date | string).toISOString(),
        ref: att.providerPaymentId ? String(att.providerPaymentId) : null,
      });
    }
    if (trf) {
      events.push({
        type: 'HOLD',
        label: trf.onHold ? 'Route Escrow Hold' : 'Route Transfer',
        status: String(trf.status || 'pending'),
        amountPaise: fromBsonInt64(trf.amountPaise ?? trf.transferAmountPaise ?? 0).toString(),
        timestamp: new Date(trf.createdAt as Date | string).toISOString(),
        ref: trf.transferId ? String(trf.transferId) : null,
      });
    }

    const row: CreatorFinanceTransaction = {
      bookingId,
      itemTitle: String(b.itemTitle || 'Collaboration'),
      brandName: String(b.brandName || 'Brand'),
      bookingStatus,
      paymentStatus,
      holdOrSettlementStatus,
      earningStatus,
      mode,
      brandPaidPaise: captured ? fromBsonInt64(att!.amountPaise).toString() : quote.totalBrandPayablePaise.toString(),
      deliverablePaise: quote.deliverablePaise.toString(),
      creatorFeePaise: quote.creatorFeePaise.toString(),
      tdsPaise: tdsPaise.toString(),
      creatorNetPaise: (quote.creatorNetPaise - tdsPaise).toString(),
      receiptNumber: att?.receiptNumber ? String(att.receiptNumber) : null,
      receiptPdfReady: Boolean(captured && att?.receiptNumber),
      taxInvoiceStatus: 'NOT_CONFIGURED',
      taxInvoiceReason: TAX_INVOICE_UNAVAILABLE_REASON,
      createdAt: new Date(b.createdAt as Date | string).toISOString(),
      events,
    };

    if (
      matchesFilters(
        {
          mode: row.mode,
          paymentStatus: row.paymentStatus,
          bookingStatus: row.bookingStatus,
          holdOrSettlementStatus: row.holdOrSettlementStatus,
          bookingId: row.bookingId,
          itemTitle: row.itemTitle,
          counterparty: row.brandName,
          receiptNumber: row.receiptNumber,
          createdAt: row.createdAt,
        },
        { ...filters, mode: selectedMode }
      )
    ) {
      allRows.push(row);
    }
  }

  const netEarningsPaise = grossEarningsPaise - platformFeesDeductedPaise - tdsDeductedPaise;
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, filters.pageSize ?? 20));
  const paged = allRows.slice((page - 1) * pageSize, page * pageSize);

  return {
    mode: selectedMode,
    summary: {
      grossEarningsPaise: grossEarningsPaise.toString(),
      platformFeesDeductedPaise: platformFeesDeductedPaise.toString(),
      tdsDeductedPaise: tdsDeductedPaise.toString(),
      netEarningsPaise: (netEarningsPaise > BigInt(0) ? netEarningsPaise : BigInt(0)).toString(),
      fundsOnHoldPaise: fundsOnHoldPaise.toString(),
      capturedWithoutHoldPaise: capturedWithoutHoldPaise.toString(),
      availableForPayoutPaise: availableForPayoutPaise.toString(),
      paidOutPaise: paidOutPaise.toString(),
    },
    transactions: paged,
    totalCount: allRows.length,
    page,
    pageSize,
  };
}

export interface BookingWorkspaceContext {
  paymentStatus: string | null;
  holdOrSettlementStatus: string;
  receiptNumber: string | null;
  receiptPdfReady: boolean;
  refundStatus: string | null;
  refundedPaise: string;
  earningStatus: string | null;
  capturedAmountPaise: string;
  totalBrandPayablePaise: string;
  creatorGrossPaise: string;
  creatorFeePaise: string;
  creatorNetPaise: string;
  isFrozen: boolean;
  activeDisputeId: string | null;
  agreementId: string | null;
  agreementVersion: number | null;
  agreementStatus: string | null;
  hasOriginalPdf: boolean;
  hasSignedPdf: boolean;
  checkoutEligible: boolean;
  checkoutBlockerReason: string | null;
}

export async function enrichBookingsWithWorkspaceContext<
  T extends { bookingId: string; status: string; quoteSnapshot: Record<string, unknown> },
>(
  items: T[],
  opts: { checkoutInfraReady: boolean; checkoutInfraBlocker?: string | null }
): Promise<Array<T & { workspaceContext: BookingWorkspaceContext }>> {
  if (items.length === 0) return [];
  const db = await getPaymentsMongoDb();
  const bookingIds = items.map((i) => i.bookingId);

  const [bookingDocs, attempts, agreements, refunds, earnings] = await Promise.all([
    db.collection('pay_bookings').find({ bookingId: { $in: bookingIds } }).toArray(),
    db.collection('pay_payment_attempts').find({ bookingId: { $in: bookingIds } }).sort({ createdAt: -1 }).toArray(),
    db.collection('pay_agreements').find({ bookingId: { $in: bookingIds }, isActive: true }).toArray(),
    db.collection('pay_refunds').find({ bookingId: { $in: bookingIds } }).sort({ createdAt: -1 }).toArray(),
    db.collection('pay_creator_earnings').find({ bookingId: { $in: bookingIds } }).toArray(),
  ]);

  const bookingMap = new Map(bookingDocs.map((b) => [String(b.bookingId), b as Record<string, unknown>]));
  const agreementMap = new Map(agreements.map((a) => [String(a.bookingId), a as Record<string, unknown>]));
  const earningMap = new Map(earnings.map((e) => [String(e.bookingId), e as Record<string, unknown>]));

  const attemptMap = new Map<string, Record<string, unknown>>();
  for (const a of attempts) {
    const bId = String(a.bookingId);
    const prev = attemptMap.get(bId);
    if (!prev || (a.status === 'CAPTURED' && prev.status !== 'CAPTURED')) {
      attemptMap.set(bId, a as Record<string, unknown>);
    }
  }

  const refundMap = new Map<string, Array<Record<string, unknown>>>();
  for (const r of refunds) {
    const bId = String(r.bookingId);
    const arr = refundMap.get(bId) ?? [];
    arr.push(r as Record<string, unknown>);
    refundMap.set(bId, arr);
  }

  return items.map((item) => {
    const bDoc = bookingMap.get(item.bookingId);
    const att = attemptMap.get(item.bookingId);
    const agr = agreementMap.get(item.bookingId);
    const earn = earningMap.get(item.bookingId);
    const bRefunds = refundMap.get(item.bookingId) ?? [];

    let quotePaise = {
      totalBrandPayablePaise: BigInt(0),
      escrowHeldPaise: BigInt(0),
      creatorFeePaise: BigInt(0),
      creatorNetPayoutPaise: BigInt(0),
    };
    try {
      quotePaise = extractQuotePaise(item.quoteSnapshot);
    } catch {
      // Fallback to 0 if legacy snapshot is incomplete
    }

    const readiness = evaluateAgreementCheckoutReadiness(agr);
    const confirmedRefundPaise = bRefunds
      .filter((r) => r.status === 'CONFIRMED')
      .reduce((sum, r) => sum + fromBsonInt64(r.amountPaise), BigInt(0));

    const canCheckoutStatus = item.status === 'SIGNED' || item.status === 'PAYMENT_PENDING';
    const captured = att?.status === 'CAPTURED';
    let checkoutBlockerReason: string | null = null;
    if (canCheckoutStatus && !captured) {
      if (!opts.checkoutInfraReady) {
        checkoutBlockerReason = opts.checkoutInfraBlocker || 'Checkout is currently disabled.';
      } else if (!readiness.eligible) {
        checkoutBlockerReason = readiness.reason;
      }
    }

    const checkoutEligible =
      canCheckoutStatus && !captured && opts.checkoutInfraReady && readiness.eligible;

    return {
      ...item,
      workspaceContext: {
        paymentStatus: att ? String(att.status) : null,
        holdOrSettlementStatus: att ? String(att.holdOrSettlementStatus || 'NONE') : 'NONE',
        receiptNumber: att?.receiptNumber ? String(att.receiptNumber) : null,
        receiptPdfReady: Boolean(captured && att?.receiptNumber),
        refundStatus: bRefunds[0] ? String(bRefunds[0].status) : null,
        refundedPaise: confirmedRefundPaise.toString(),
        earningStatus: earn ? String(earn.status) : null,
        capturedAmountPaise: captured ? fromBsonInt64(att!.amountPaise).toString() : '0',
        totalBrandPayablePaise: quotePaise.totalBrandPayablePaise.toString(),
        creatorGrossPaise: quotePaise.escrowHeldPaise.toString(),
        creatorFeePaise: quotePaise.creatorFeePaise.toString(),
        creatorNetPaise: quotePaise.creatorNetPayoutPaise.toString(),
        isFrozen: Boolean(bDoc?.isFrozen),
        activeDisputeId: bDoc?.activeDisputeId ? String(bDoc.activeDisputeId) : null,
        agreementId: agr?.agreementId ? String(agr.agreementId) : null,
        agreementVersion: agr?.version ? Number(agr.version) : null,
        agreementStatus: agr?.status ? String(agr.status) : null,
        hasOriginalPdf: Boolean(agr?.pdfSha256),
        hasSignedPdf: Boolean(agr?.signedPdfSha256),
        checkoutEligible,
        checkoutBlockerReason,
      },
    };
  });
}
