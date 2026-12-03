'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';

interface BrandTransaction {
  bookingId: string;
  itemTitle: string;
  creatorName: string;
  bookingStatus: string;
  paymentStatus: string;
  holdOrSettlementStatus: string;
  mode: 'TEST' | 'LIVE';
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
  events: Array<{
    type: string;
    label: string;
    status: string;
    amountPaise: string;
    timestamp: string;
    ref?: string | null;
  }>;
}

interface BrandFinanceResponse {
  mode: 'TEST' | 'LIVE' | 'ALL';
  summary: {
    totalPaidPaise: string;
    pendingPaymentsPaise: string;
    fundsOnHoldPaise: string;
    capturedWithoutHoldPaise: string;
    refundsReceivedPaise: string;
  };
  transactions: BrandTransaction[];
  totalCount: number;
  page: number;
  pageSize: number;
}

function formatPaise(paiseStr: string | undefined): string {
  const raw = paiseStr && /^\d+$/.test(paiseStr) ? BigInt(paiseStr) : BigInt(0);
  const rupees = raw / BigInt(100);
  const rem = raw % BigInt(100);
  const formatted = rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return rem === BigInt(0) ? `₹${formatted}` : `₹${formatted}.${rem.toString().padStart(2, '0')}`;
}

export function BrandFinanceDashboard({ defaultTab = 'overview' }: { defaultTab?: 'overview' | 'transactions' | 'documents' }) {
  const searchParams = useSearchParams();
  const initialBookingId = searchParams.get('bookingId') || '';
  const initialTabParam = searchParams.get('tab');
  const [tab, setTab] = useState<'overview' | 'transactions' | 'documents'>(
    initialTabParam === 'transactions' || initialTabParam === 'documents'
      ? initialTabParam
      : initialBookingId
        ? 'transactions'
        : defaultTab
  );
  const [mode, setMode] = useState<'TEST' | 'LIVE'>('TEST');
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState(initialBookingId);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<BrandFinanceResponse | null>(null);
  const [selected, setSelected] = useState<BrandTransaction | null>(null);
  const [loading, setLoading] = useState(true);

  const loadFinance = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ mode, status, page: String(page), pageSize: '15' });
      if (search.trim()) qs.set('search', search.trim());
      if (fromDate) qs.set('fromDate', fromDate);
      if (toDate) qs.set('toDate', toDate);
      const res = await fetch(`/api/brand/finance?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as BrandFinanceResponse;
        setData(json);
        if (initialBookingId && !selected) {
          const match = json.transactions.find((t) => t.bookingId === initialBookingId);
          if (match) setSelected(match);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [mode, status, search, fromDate, toDate, page, initialBookingId, selected]);

  useEffect(() => {
    void loadFinance();
  }, [loadFinance]);

  const summary = data?.summary;
  const transactions = data?.transactions ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {(['overview', 'transactions', 'documents'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                tab === t
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card text-foreground border-border hover:bg-muted/50'
              }`}
            >
              {t === 'overview' ? 'Overview' : t === 'transactions' ? 'Transactions' : 'Documents'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Ledger Scope:</span>
          {(['TEST', 'LIVE'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-md font-semibold border ${
                mode === m
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                  : 'bg-card text-muted-foreground border-border'
              }`}
            >
              {m === 'TEST' ? 'Test Mode' : 'Live Mode'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Total Paid ({mode})</div>
          <div className="text-xl font-bold text-foreground mt-1">{formatPaise(summary?.totalPaidPaise)}</div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Pending Payments</div>
          <div className="text-xl font-bold text-foreground mt-1">{formatPaise(summary?.pendingPaymentsPaise)}</div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Funds on Hold (Route)</div>
          <div className="text-xl font-bold text-foreground mt-1">{formatPaise(summary?.fundsOnHoldPaise)}</div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Captured · Hold Pending</div>
          <div className="text-xl font-bold text-amber-600 dark:text-amber-400 mt-1">
            {formatPaise(summary?.capturedWithoutHoldPaise)}
          </div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Refunds Received</div>
          <div className="text-xl font-bold text-foreground mt-1">{formatPaise(summary?.refundsReceivedPaise)}</div>
        </div>
      </div>

      {tab !== 'overview' && (
        <div className="p-4 rounded-xl bg-card border border-border flex flex-wrap gap-3 items-end text-xs">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-muted-foreground mb-1">Search Booking / Creator / Receipt</label>
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="bkg_... or RCPT-..."
              className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
          </div>
          <div>
            <label className="block text-muted-foreground mb-1">Status</label>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
            >
              <option value="ALL">All Statuses</option>
              <option value="CAPTURED">Captured</option>
              <option value="CAPTURED_NO_ROUTE">Captured · Hold Pending</option>
              <option value="ROUTE_HELD">Funds on Hold</option>
              <option value="VERIFICATION_PENDING">Verification Pending</option>
              <option value="PAYMENT_PENDING">Payment Pending</option>
            </select>
          </div>
          <div>
            <label className="block text-muted-foreground mb-1">From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
          </div>
          <div>
            <label className="block text-muted-foreground mb-1">To</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
          </div>
        </div>
      )}

      <div className="rounded-xl bg-card border border-border overflow-x-auto">
        {loading ? (
          <div className="p-6 text-xs text-muted-foreground">Loading finance records...</div>
        ) : transactions.length === 0 ? (
          <div className="p-6 text-xs text-muted-foreground">No {mode.toLowerCase()} transactions found.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/30 text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Booking</th>
                <th className="p-3 font-medium">Authorized / Captured</th>
                <th className="p-3 font-medium">Fees &amp; GST</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">Receipt / Invoice</th>
                <th className="p-3 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {transactions.map((tx) => (
                <tr key={tx.bookingId} className="hover:bg-muted/20">
                  <td className="p-3">
                    <div className="font-semibold text-foreground">{tx.itemTitle}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {tx.creatorName} · {tx.bookingId.slice(0, 18)}…
                    </div>
                  </td>
                  <td className="p-3">
                    <div className="font-semibold text-foreground">
                      {formatPaise(tx.capturedAmountPaise)} / {formatPaise(tx.authorizedTotalPaise)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">{tx.mode}</div>
                  </td>
                  <td className="p-3 text-[11px] text-muted-foreground">
                    Fee: {formatPaise(tx.brandFeePaise)} · GST: {formatPaise(tx.gstPaise)}
                  </td>
                  <td className="p-3">
                    <div className="font-medium text-foreground">{tx.paymentStatus}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {tx.holdOrSettlementStatus === 'CAPTURED_NO_ROUTE'
                        ? 'Payment captured · Funds hold pending'
                        : tx.holdOrSettlementStatus}
                    </div>
                  </td>
                  <td className="p-3 space-y-1">
                    {tx.receiptPdfReady && tx.receiptNumber ? (
                      <a
                        href={`/api/bookings/${encodeURIComponent(tx.bookingId)}/receipt/pdf`}
                        className="inline-block underline font-semibold text-primary"
                      >
                        {tx.receiptNumber} (PDF)
                      </a>
                    ) : (
                      <span className="text-muted-foreground">Receipt pending capture</span>
                    )}
                    <div className="text-[10px] text-muted-foreground">{tx.taxInvoiceReason}</div>
                  </td>
                  <td className="p-3">
                    <button
                      type="button"
                      onClick={() => setSelected(tx)}
                      className="underline font-medium text-foreground"
                    >
                      Timeline
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {data && data.totalCount > data.pageSize && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Page {data.page} of {Math.ceil(data.totalCount / data.pageSize)} ({data.totalCount} total)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 rounded border border-border disabled:opacity-50"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page * data.pageSize >= data.totalCount}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1 rounded border border-border disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {selected && (
        <div className="p-5 rounded-xl bg-card border border-border space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-semibold text-sm text-foreground">
                Transaction Detail · {selected.bookingId}
              </h4>
              <p className="text-muted-foreground">
                Order: {selected.providerOrderId ?? '—'} · Payment: {selected.providerPaymentId ?? '—'}
              </p>
            </div>
            <button type="button" onClick={() => setSelected(null)} className="underline">
              Close
            </button>
          </div>
          <div className="space-y-2">
            {selected.events.map((ev, idx) => (
              <div key={idx} className="p-2.5 rounded-lg border border-border bg-muted/20 flex justify-between gap-3">
                <div>
                  <span className="font-semibold text-foreground">{ev.label}</span>
                  {ev.ref && <span className="text-muted-foreground ml-2">({ev.ref})</span>}
                </div>
                <div className="text-right">
                  <span className="font-semibold">{formatPaise(ev.amountPaise)}</span>
                  <span className="text-muted-foreground ml-2">{new Date(ev.timestamp).toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>
          <Link href="/brand/offers" className="inline-block underline font-semibold text-primary">
            Back to Offers &amp; Bookings →
          </Link>
        </div>
      )}
    </div>
  );
}
