'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  classifyBookingTab,
  formatPaiseInr,
  HISTORY_FILTERS,
  matchesHistoryFilter,
  OFFERS_TABS,
  type HistoryFilter,
  type OffersTab,
} from '@/lib/bookings/offers-workspace';
import { BookingAgreementPanel } from './booking-agreement-panel';
import { BookingAttachmentsPanel } from './booking-attachments-panel';
import { BookingDeliveryPanel } from './booking-delivery-panel';
import { BookingPaymentPanel } from './booking-payment-panel';

const REJECTION_REASONS = [
  'Budget too low',
  'Timeline unavailable',
  'Category mismatch',
  'Scope unclear',
  'Other',
];

export interface WorkspaceBookingItem {
  bookingId: string;
  brandName?: string;
  creatorName?: string;
  creatorSlug?: string | null;
  itemTitle: string;
  itemKind?: string;
  pricingType: string;
  status: string;
  quantity: number;
  deliveryDate: string;
  brief: string;
  assetIds?: string[];
  counterRound: number;
  rejectionReason?: string | null;
  expiresAt: string;
  createdAt: string;
  quoteSnapshot: Record<string, unknown>;
  workspaceContext?: {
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
  };
}

interface BookingEventItem {
  eventId: string;
  eventType: string;
  actorRole: string;
  fromStatus: string | null;
  toStatus: string;
  reason: string | null;
  createdAt: string;
}

type DetailSection = 'overview' | 'documents' | 'work_payments' | 'activity';

const TAB_LABELS: Record<OffersTab, string> = {
  offers: 'Offers',
  ongoing: 'Ongoing',
  payments: 'Payments',
  history: 'History',
};

const PAGE_SIZE = 10;

export function OffersWorkspace({ viewerRole }: { viewerRole: 'BRAND' | 'CREATOR' }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const initialTab = (searchParams.get('tab') as OffersTab) || 'offers';
  const [activeTab, setActiveTab] = useState<OffersTab>(
    OFFERS_TABS.includes(initialTab) ? initialTab : 'offers'
  );
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>(
    (searchParams.get('history') as HistoryFilter) || 'ALL'
  );
  const [searchQuery, setSearchQuery] = useState(searchParams.get('q') || '');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || 'ALL');
  const [fromDate, setFromDate] = useState(searchParams.get('from') || '');
  const [toDate, setToDate] = useState(searchParams.get('to') || '');
  const [page, setPage] = useState(Math.max(1, Number(searchParams.get('page') || 1)));
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(
    searchParams.get('bookingId')
  );
  const [detailSection, setDetailSection] = useState<DetailSection>('overview');

  const [bookings, setBookings] = useState<WorkspaceBookingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedBriefs, setExpandedBriefs] = useState<Record<string, boolean>>({});
  const [eventsByBooking, setEventsByBooking] = useState<Record<string, BookingEventItem[]>>({});
  const [loadingEventsId, setLoadingEventsId] = useState<string | null>(null);

  // Creator negotiation modals/inline forms
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState(REJECTION_REASONS[0]);
  const [counteringId, setCounteringId] = useState<string | null>(null);
  const [counterDate, setCounterDate] = useState('');
  const [counterPrice, setCounterPrice] = useState('');
  const [counterNote, setCounterNote] = useState('');

  const syncUrl = useCallback(
    (next: {
      tab?: OffersTab;
      bookingId?: string | null;
      q?: string;
      status?: string;
      history?: HistoryFilter;
      page?: number;
    }) => {
      const params = new URLSearchParams(searchParams.toString());
      const t = next.tab ?? activeTab;
      params.set('tab', t);
      const bId = next.bookingId !== undefined ? next.bookingId : selectedBookingId;
      if (bId) params.set('bookingId', bId);
      else params.delete('bookingId');
      const q = next.q !== undefined ? next.q : searchQuery;
      if (q.trim()) params.set('q', q.trim());
      else params.delete('q');
      const st = next.status !== undefined ? next.status : statusFilter;
      if (st && st !== 'ALL') params.set('status', st);
      else params.delete('status');
      const hf = next.history ?? historyFilter;
      if (t === 'history' && hf !== 'ALL') params.set('history', hf);
      else params.delete('history');
      const pg = next.page ?? page;
      if (pg > 1) params.set('page', String(pg));
      else params.delete('page');
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [activeTab, historyFilter, page, pathname, router, searchParams, searchQuery, selectedBookingId, statusFilter]
  );

  const loadBookings = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const endpoint = viewerRole === 'BRAND' ? '/api/bookings?limit=50' : '/api/creator/inbox?limit=50';
      const res = await fetch(endpoint, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to load bookings');
      } else {
        const items = (Array.isArray(data.items) ? data.items : []) as WorkspaceBookingItem[];
        items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        setBookings(items);
      }
    } catch {
      setErrorMsg('Network error loading bookings.');
    } finally {
      setLoading(false);
    }
  }, [viewerRole]);

  useEffect(() => {
    void loadBookings();
  }, [loadBookings]);

  const loadActivity = useCallback(async (bookingId: string) => {
    setLoadingEventsId(bookingId);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && Array.isArray(data.events)) {
        setEventsByBooking((prev) => ({ ...prev, [bookingId]: data.events }));
      }
    } finally {
      setLoadingEventsId(null);
    }
  }, []);

  useEffect(() => {
    if (selectedBookingId && !eventsByBooking[selectedBookingId]) {
      void loadActivity(selectedBookingId);
    }
  }, [selectedBookingId, eventsByBooking, loadActivity]);

  const classified = useMemo(() => {
    return bookings.map((b) => {
      const ctx = b.workspaceContext;
      const tab = classifyBookingTab({
        status: b.status,
        isFrozen: ctx?.isFrozen,
        paymentStatus: ctx?.paymentStatus,
        holdOrSettlementStatus: ctx?.holdOrSettlementStatus,
        earningStatus: ctx?.earningStatus,
        refundStatus: ctx?.refundStatus,
      });
      return { booking: b, tab };
    });
  }, [bookings]);

  const tabCounts = useMemo(() => {
    const counts: Record<OffersTab, number> = { offers: 0, ongoing: 0, payments: 0, history: 0 };
    for (const row of classified) counts[row.tab] += 1;
    return counts;
  }, [classified]);

  const filteredItems = useMemo(() => {
    return classified
      .filter((row) => row.tab === activeTab)
      .map((row) => row.booking)
      .filter((b) => {
        if (activeTab === 'history') {
          const ok = matchesHistoryFilter(
            {
              status: b.status,
              refundStatus: b.workspaceContext?.refundStatus,
              holdOrSettlementStatus: b.workspaceContext?.holdOrSettlementStatus,
              earningStatus: b.workspaceContext?.earningStatus,
            },
            historyFilter
          );
          if (!ok) return false;
        }
        if (statusFilter !== 'ALL') {
          const target = statusFilter.toUpperCase();
          if (
            b.status.toUpperCase() !== target &&
            (b.workspaceContext?.holdOrSettlementStatus || '').toUpperCase() !== target &&
            (b.workspaceContext?.paymentStatus || '').toUpperCase() !== target
          ) {
            return false;
          }
        }
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          const counterparty = (viewerRole === 'BRAND' ? b.creatorName : b.brandName) || '';
          const hay = `${b.bookingId} ${b.itemTitle} ${counterparty}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (fromDate) {
          const fromMs = Date.parse(fromDate);
          if (Number.isFinite(fromMs) && Date.parse(b.createdAt) < fromMs) return false;
        }
        if (toDate) {
          const toMs = Date.parse(toDate);
          if (Number.isFinite(toMs) && Date.parse(b.createdAt) > toMs + 86_400_000) return false;
        }
        return true;
      });
  }, [activeTab, classified, fromDate, historyFilter, searchQuery, statusFilter, toDate, viewerRole]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const pagedItems = filteredItems.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const selectedBooking =
    bookings.find((b) => b.bookingId === selectedBookingId) ?? null;

  const handleSelectTab = (t: OffersTab) => {
    setActiveTab(t);
    setPage(1);
    setSelectedBookingId(null);
    syncUrl({ tab: t, bookingId: null, page: 1 });
  };

  const handleOpenDetail = (bookingId: string) => {
    setSelectedBookingId(bookingId);
    setDetailSection('overview');
    syncUrl({ bookingId });
  };

  const handleCloseDetail = () => {
    setSelectedBookingId(null);
    syncUrl({ bookingId: null });
  };

  const handleBrandCancel = async (bookingId: string) => {
    setBusyId(bookingId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Withdrawn by brand' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to cancel booking');
        return;
      }
      await loadBookings();
    } catch {
      setErrorMsg('Network error cancelling booking');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreatorAccept = async (bookingId: string) => {
    setBusyId(bookingId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/accept`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to accept offer');
        return;
      }
      await loadBookings();
    } catch {
      setErrorMsg('Network error accepting offer');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreatorReject = async (bookingId: string) => {
    setBusyId(bookingId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to reject offer');
        return;
      }
      setRejectingId(null);
      await loadBookings();
    } catch {
      setErrorMsg('Network error rejecting offer');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreatorCounter = async (bookingId: string) => {
    setBusyId(bookingId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/counter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveryDate: counterDate || undefined,
          proposedBasePriceInr: counterPrice ? Number(counterPrice) : undefined,
          note: counterNote || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to send counteroffer');
        return;
      }
      setCounteringId(null);
      setCounterDate('');
      setCounterPrice('');
      setCounterNote('');
      await loadBookings();
    } catch {
      setErrorMsg('Network error sending counteroffer');
    } finally {
      setBusyId(null);
    }
  };

  const renderPrimaryNextStep = (b: WorkspaceBookingItem) => {
    const ctx = b.workspaceContext;
    if (ctx?.isFrozen) return 'Dispute freeze active — awaiting admin review';
    switch (b.status) {
      case 'REQUESTED':
        return viewerRole === 'CREATOR' ? 'Creator action: Accept, Counter, or Reject' : 'Awaiting Creator response';
      case 'COUNTERED':
        return viewerRole === 'BRAND' ? 'Brand action: Review counteroffer' : 'Counteroffer sent — awaiting Brand';
      case 'ACCEPTED':
        return 'Next: Generate Agreement PDF';
      case 'AGREEMENT_PENDING':
        return 'Next: Complete Brand & Creator signatures';
      case 'SIGNED':
        return viewerRole === 'BRAND' ? 'Next: Complete escrow checkout' : 'Awaiting Brand payment';
      case 'PAYMENT_PENDING':
        if (ctx?.holdOrSettlementStatus === 'CAPTURED_NO_ROUTE') {
          return 'Payment captured · Funds hold pending';
        }
        if (ctx?.paymentStatus === 'VERIFICATION_PENDING') {
          return 'Payment verification pending';
        }
        return viewerRole === 'BRAND' ? 'Action: Complete or retry payment' : 'Awaiting Brand payment';
      case 'FUNDS_SECURED':
      case 'IN_PRODUCTION':
      case 'SCRIPT_PENDING':
        return viewerRole === 'CREATOR' ? 'Creator action: Submit script/draft' : 'Creator in production';
      case 'DRAFT_SUBMITTED':
        return viewerRole === 'BRAND' ? 'Brand action: Review submitted draft' : 'Awaiting Brand review';
      case 'REVISION_REQUESTED':
        return viewerRole === 'CREATOR' ? 'Creator action: Upload revised draft' : 'Awaiting Creator revision';
      case 'DRAFT_APPROVED':
      case 'LIVE_LINK_PENDING':
        return viewerRole === 'CREATOR' ? 'Creator action: Submit live post link' : 'Awaiting live link';
      case 'COMPLETED':
        return ctx?.holdOrSettlementStatus === 'SETTLED_VIA_ROUTE' || ctx?.earningStatus === 'PAID_OUT'
          ? 'Completed & settled'
          : 'Work completed · Settlement/payout pending';
      default:
        return `Status: ${b.status}`;
    }
  };

  return (
    <div className="space-y-5">
      {/* Top-Level 4 Accessible Tabs */}
      <div
        role="tablist"
        aria-label="Booking Workspace Sections"
        className="flex flex-wrap items-center gap-2 border-b border-border pb-3"
      >
        {OFFERS_TABS.map((t, idx) => {
          const isSelected = activeTab === t;
          return (
            <button
              key={t}
              role="tab"
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              type="button"
              onClick={() => handleSelectTab(t)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  handleSelectTab(OFFERS_TABS[(idx + 1) % OFFERS_TABS.length]);
                } else if (e.key === 'ArrowLeft') {
                  handleSelectTab(OFFERS_TABS[(idx - 1 + OFFERS_TABS.length) % OFFERS_TABS.length]);
                }
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                isSelected
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card text-foreground border-border hover:bg-muted/50'
              }`}
            >
              {TAB_LABELS[t]} ({tabCounts[t]})
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => void loadBookings()} className="underline font-semibold">
            Retry
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="p-4 rounded-xl bg-card border border-border flex flex-wrap gap-3 items-end text-xs">
        <div className="flex-1 min-w-[200px]">
          <label className="block text-muted-foreground mb-1">Search Booking ID, Campaign, or Counterparty</label>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
              syncUrl({ q: e.target.value, page: 1 });
            }}
            placeholder="bkg_... or creator/brand name"
            className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
        </div>
        <div>
          <label className="block text-muted-foreground mb-1">Status</label>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
              syncUrl({ status: e.target.value, page: 1 });
            }}
            className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
          >
            <option value="ALL">All Statuses</option>
            <option value="REQUESTED">REQUESTED</option>
            <option value="AGREEMENT_PENDING">AGREEMENT_PENDING</option>
            <option value="SIGNED">SIGNED</option>
            <option value="PAYMENT_PENDING">PAYMENT_PENDING</option>
            <option value="CAPTURED_NO_ROUTE">CAPTURED_NO_ROUTE</option>
            <option value="FUNDS_SECURED">FUNDS_SECURED</option>
            <option value="DRAFT_SUBMITTED">DRAFT_SUBMITTED</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="CANCELLED">CANCELLED</option>
            <option value="REJECTED">REJECTED</option>
            <option value="EXPIRED">EXPIRED</option>
          </select>
        </div>
        {activeTab === 'history' && (
          <div>
            <label className="block text-muted-foreground mb-1">Outcome</label>
            <select
              value={historyFilter}
              onChange={(e) => {
                const val = e.target.value as HistoryFilter;
                setHistoryFilter(val);
                setPage(1);
                syncUrl({ history: val, page: 1 });
              }}
              className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
            >
              {HISTORY_FILTERS.map((hf) => (
                <option key={hf} value={hf}>
                  {hf}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-muted-foreground mb-1">From</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
          />
        </div>
        <div>
          <label className="block text-muted-foreground mb-1">To</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
          />
        </div>
      </div>

      {/* Selected Booking Detail View */}
      {selectedBooking && (
        <div className="p-5 rounded-2xl bg-card border-2 border-primary/40 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-foreground">{selectedBooking.itemTitle}</h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-border bg-muted text-foreground">
                  {selectedBooking.status}
                </span>
                {selectedBooking.workspaceContext?.holdOrSettlementStatus === 'CAPTURED_NO_ROUTE' && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                    Payment captured · Funds hold pending
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Ref: <span className="font-mono">{selectedBooking.bookingId}</span> ·{' '}
                {viewerRole === 'BRAND'
                  ? `Creator: ${selectedBooking.creatorName ?? 'Creator'}`
                  : `Brand: ${selectedBooking.brandName ?? 'Brand'}`}{' '}
                · Qty {selectedBooking.quantity} · Target Delivery {selectedBooking.deliveryDate}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCloseDetail}
              className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold hover:bg-muted"
            >
              ← Back to List
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                ['overview', 'Overview'],
                ['documents', 'Agreement & Documents'],
                ['work_payments', 'Payments & Deliverables'],
                ['activity', 'Activity'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setDetailSection(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  detailSection === key
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background text-foreground border-border hover:bg-muted/40'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {detailSection === 'overview' && (
            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-xl border border-border bg-muted/20">
                <div className="font-semibold text-foreground mb-1">Campaign Brief</div>
                <p className="text-muted-foreground whitespace-pre-wrap">{selectedBooking.brief}</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl border border-border bg-muted/20">
                  <div className="text-muted-foreground">
                    {viewerRole === 'BRAND' ? 'Authorized Total (incl. GST)' : 'Net Earnings (before TDS)'}
                  </div>
                  <div className="text-base font-bold text-foreground mt-1">
                    {viewerRole === 'BRAND'
                      ? formatPaiseInr(selectedBooking.workspaceContext?.totalBrandPayablePaise)
                      : formatPaiseInr(selectedBooking.workspaceContext?.creatorNetPaise)}
                  </div>
                  {viewerRole === 'CREATOR' && (
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      Gross {formatPaiseInr(selectedBooking.workspaceContext?.creatorGrossPaise)} − Fee{' '}
                      {formatPaiseInr(selectedBooking.workspaceContext?.creatorFeePaise)} (Brand paid{' '}
                      {formatPaiseInr(selectedBooking.workspaceContext?.totalBrandPayablePaise)})
                    </div>
                  )}
                </div>
                <div className="p-3.5 rounded-xl border border-border bg-muted/20">
                  <div className="text-muted-foreground">Captured / Held / Refunded</div>
                  <div className="text-sm font-semibold text-foreground mt-1">
                    Paid: {formatPaiseInr(selectedBooking.workspaceContext?.capturedAmountPaise)} · Refunded:{' '}
                    {formatPaiseInr(selectedBooking.workspaceContext?.refundedPaise)}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    Protection: {selectedBooking.workspaceContext?.holdOrSettlementStatus ?? 'NONE'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-border bg-muted/20">
                  <div className="text-muted-foreground">Next Action</div>
                  <div className="text-sm font-semibold text-foreground mt-1">
                    {renderPrimaryNextStep(selectedBooking)}
                  </div>
                  <Link
                    href={
                      viewerRole === 'BRAND'
                        ? `/brand/finance?bookingId=${encodeURIComponent(selectedBooking.bookingId)}`
                        : `/creator/earnings?bookingId=${encodeURIComponent(selectedBooking.bookingId)}`
                    }
                    className="inline-block underline font-semibold text-primary mt-1"
                  >
                    Open in Finance →
                  </Link>
                </div>
              </div>
            </div>
          )}

          {detailSection === 'documents' && (
            <div className="space-y-4">
              <BookingAgreementPanel
                bookingId={selectedBooking.bookingId}
                bookingStatus={selectedBooking.status}
                viewerRole={viewerRole}
                onStatusUpdated={() => void loadBookings()}
              />
              <BookingAttachmentsPanel
                bookingId={selectedBooking.bookingId}
                assetCount={selectedBooking.assetIds?.length ?? 0}
              />
              <div className="p-4 rounded-xl border border-border bg-muted/30 space-y-2 text-xs">
                <div className="font-bold text-foreground">Payment Receipt &amp; Tax Invoice</div>
                {selectedBooking.workspaceContext?.receiptPdfReady &&
                selectedBooking.workspaceContext?.receiptNumber ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-foreground">
                      Receipt <span className="font-mono">{selectedBooking.workspaceContext.receiptNumber}</span>{' '}
                      (Test Mode Payment Receipt)
                    </span>
                    <a
                      href={`/api/bookings/${encodeURIComponent(selectedBooking.bookingId)}/receipt/pdf`}
                      className="px-3 py-1.5 rounded-lg border border-border bg-card font-semibold text-primary hover:bg-muted"
                    >
                      Download Receipt PDF
                    </a>
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    Payment Receipt will be generated once payment capture is confirmed.
                  </p>
                )}
                <div className="text-[11px] text-muted-foreground pt-1 border-t border-border">
                  Tax Invoice: <span className="font-semibold">NOT_CONFIGURED</span> — Pending CA-approved GST/SAC
                  numbering and issuer tax configuration.
                </div>
              </div>
            </div>
          )}

          {detailSection === 'work_payments' && (
            <div className="space-y-4">
              <BookingPaymentPanel
                bookingId={selectedBooking.bookingId}
                bookingStatus={selectedBooking.status}
                viewerRole={viewerRole}
                onStatusUpdated={() => void loadBookings()}
              />
              <BookingDeliveryPanel
                bookingId={selectedBooking.bookingId}
                bookingStatus={selectedBooking.status}
                viewerRole={viewerRole}
                onStatusUpdated={() => void loadBookings()}
              />
            </div>
          )}

          {detailSection === 'activity' && (
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">Recorded Booking Events</span>
                <button
                  type="button"
                  onClick={() => void loadActivity(selectedBooking.bookingId)}
                  className="underline text-muted-foreground hover:text-foreground"
                >
                  Refresh Activity
                </button>
              </div>
              {loadingEventsId === selectedBooking.bookingId ? (
                <p className="text-muted-foreground">Loading recorded events...</p>
              ) : (eventsByBooking[selectedBooking.bookingId] ?? []).length === 0 ? (
                <p className="text-muted-foreground">No recorded events found for this booking.</p>
              ) : (
                <div className="space-y-1.5">
                  {(eventsByBooking[selectedBooking.bookingId] ?? []).map((ev) => (
                    <div
                      key={ev.eventId}
                      className="p-2.5 rounded-lg border border-border bg-muted/20 flex flex-wrap justify-between gap-2"
                    >
                      <div>
                        <span className="font-semibold text-foreground">{ev.eventType}</span>{' '}
                        <span className="text-muted-foreground">by {ev.actorRole}</span>
                        {ev.reason && <span className="text-muted-foreground"> — {ev.reason}</span>}
                      </div>
                      <span className="text-muted-foreground">{new Date(ev.createdAt).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Compact List Cards */}
      {loading ? (
        <div className="p-6 rounded-xl bg-card border border-border text-xs text-muted-foreground">
          Loading {TAB_LABELS[activeTab].toLowerCase()}...
        </div>
      ) : pagedItems.length === 0 ? (
        <div className="p-8 rounded-xl bg-card border border-border text-center space-y-2">
          <div className="text-sm font-semibold text-foreground">
            No bookings in {TAB_LABELS[activeTab]}
          </div>
          <p className="text-xs text-muted-foreground">
            Try clearing your search/status filters or switching to another lifecycle tab.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {pagedItems.map((b) => {
            const ctx = b.workspaceContext;
            const isLockedQuote = b.status !== 'REQUESTED' && b.status !== 'COUNTERED';
            const counterparty =
              viewerRole === 'BRAND' ? (b.creatorName ?? 'Creator') : (b.brandName ?? 'Brand');
            const isExpanded = Boolean(expandedBriefs[b.bookingId]);
            const displayAmount =
              viewerRole === 'BRAND'
                ? formatPaiseInr(ctx?.totalBrandPayablePaise)
                : formatPaiseInr(ctx?.creatorNetPaise);

            return (
              <div
                key={b.bookingId}
                className="p-4 rounded-xl bg-card border border-border space-y-3 hover:border-border/80 transition-colors"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-foreground">{b.itemTitle}</span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-border bg-muted text-foreground">
                        {b.status}
                      </span>
                      {ctx?.holdOrSettlementStatus === 'CAPTURED_NO_ROUTE' && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                          Payment captured · Funds hold pending
                        </span>
                      )}
                      {!isLockedQuote && b.pricingType === 'NEGOTIABLE' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium border border-border text-muted-foreground">
                          NEGOTIABLE
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      <span className="font-mono">{b.bookingId.slice(0, 16)}…</span> · {counterparty} · Qty{' '}
                      {b.quantity} · Due {b.deliveryDate}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-base font-bold text-foreground">{displayAmount}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {viewerRole === 'BRAND' ? 'Authorized Total (incl. GST)' : 'Est. Net (before TDS)'}
                    </div>
                  </div>
                </div>

                <div className="text-xs text-muted-foreground">
                  <p className={isExpanded ? '' : 'line-clamp-2'}>{b.brief}</p>
                  {b.brief.length > 140 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedBriefs((prev) => ({ ...prev, [b.bookingId]: !prev[b.bookingId] }))
                      }
                      className="underline font-medium text-foreground mt-0.5"
                    >
                      {isExpanded ? 'Show less' : 'Read full brief'}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border text-xs">
                  <span className="text-muted-foreground font-medium">{renderPrimaryNextStep(b)}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {ctx?.hasSignedPdf && (
                      <a
                        href={`/api/bookings/${encodeURIComponent(b.bookingId)}/agreement/pdf?signed=1&download=1${ctx.agreementVersion ? `&version=${ctx.agreementVersion}` : ''}`}
                        className="px-2.5 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold"
                      >
                        Signed PDF
                      </a>
                    )}
                    {ctx?.receiptPdfReady && (
                      <a
                        href={`/api/bookings/${encodeURIComponent(b.bookingId)}/receipt/pdf`}
                        className="px-2.5 py-1 rounded-lg border border-border bg-background text-primary font-semibold"
                      >
                        Receipt PDF
                      </a>
                    )}
                    {viewerRole === 'BRAND' && (b.status === 'REQUESTED' || b.status === 'COUNTERED') && (
                      <button
                        type="button"
                        disabled={busyId === b.bookingId}
                        onClick={() => void handleBrandCancel(b.bookingId)}
                        className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 font-semibold"
                      >
                        Withdraw
                      </button>
                    )}
                    {viewerRole === 'CREATOR' && (b.status === 'REQUESTED' || b.status === 'COUNTERED') && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === b.bookingId}
                          onClick={() => void handleCreatorAccept(b.bookingId)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => setCounteringId(counteringId === b.bookingId ? null : b.bookingId)}
                          className="px-2.5 py-1 rounded-lg border border-border font-semibold"
                        >
                          Counter
                        </button>
                        <button
                          type="button"
                          onClick={() => setRejectingId(rejectingId === b.bookingId ? null : b.bookingId)}
                          className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 font-semibold"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenDetail(b.bookingId)}
                      className="px-3 py-1 rounded-lg bg-primary text-primary-foreground font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      Open Details
                    </button>
                  </div>
                </div>

                {rejectingId === b.bookingId && (
                  <div className="p-3 rounded-lg border border-border bg-muted/20 flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      className="px-2.5 py-1 rounded border border-border bg-background"
                    >
                      {REJECTION_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyId === b.bookingId}
                      onClick={() => void handleCreatorReject(b.bookingId)}
                      className="px-3 py-1 rounded bg-rose-600 text-white font-semibold"
                    >
                      Confirm Reject
                    </button>
                  </div>
                )}

                {counteringId === b.bookingId && (
                  <div className="p-3 rounded-lg border border-border bg-muted/20 flex flex-wrap items-center gap-2 text-xs">
                    <input
                      type="number"
                      placeholder="New Base Price (INR)"
                      value={counterPrice}
                      onChange={(e) => setCounterPrice(e.target.value)}
                      className="px-2.5 py-1 rounded border border-border bg-background w-40"
                    />
                    <input
                      type="date"
                      value={counterDate}
                      onChange={(e) => setCounterDate(e.target.value)}
                      className="px-2.5 py-1 rounded border border-border bg-background"
                    />
                    <input
                      type="text"
                      placeholder="Note"
                      value={counterNote}
                      onChange={(e) => setCounterNote(e.target.value)}
                      className="px-2.5 py-1 rounded border border-border bg-background flex-1 min-w-[140px]"
                    />
                    <button
                      type="button"
                      disabled={busyId === b.bookingId}
                      onClick={() => void handleCreatorCounter(b.bookingId)}
                      className="px-3 py-1 rounded bg-primary text-primary-foreground font-semibold"
                    >
                      Send Counter
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Page {page} of {totalPages} ({filteredItems.length} bookings)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => {
                const next = Math.max(1, page - 1);
                setPage(next);
                syncUrl({ page: next });
              }}
              className="px-3 py-1 rounded border border-border disabled:opacity-50"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => {
                const next = Math.min(totalPages, page + 1);
                setPage(next);
                syncUrl({ page: next });
              }}
              className="px-3 py-1 rounded border border-border disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
