'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';

interface CreatorTransaction {
  bookingId: string;
  itemTitle: string;
  brandName: string;
  bookingStatus: string;
  paymentStatus: string;
  holdOrSettlementStatus: string;
  earningStatus: string;
  mode: 'TEST' | 'LIVE';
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
  events: Array<{
    type: string;
    label: string;
    status: string;
    amountPaise: string;
    timestamp: string;
    ref?: string | null;
  }>;
}

interface CreatorFinanceResponse {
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
  transactions: CreatorTransaction[];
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

export function CreatorFinanceDashboard() {
  const searchParams = useSearchParams();
  const initialBookingId = searchParams.get('bookingId') || '';
  const [tab, setTab] = useState<'overview' | 'transactions' | 'documents'>(
    initialBookingId ? 'transactions' : 'overview'
  );
  const [mode, setMode] = useState<'TEST' | 'LIVE'>('TEST');
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState(initialBookingId);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CreatorFinanceResponse | null>(null);
  const [selected, setSelected] = useState<CreatorTransaction | null>(null);
  const [loading, setLoading] = useState(true);

  const loadFinance = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ mode, status, page: String(page), pageSize: '15' });
      if (search.trim()) qs.set('search', search.trim());
      if (fromDate) qs.set('fromDate', fromDate);
      if (toDate) qs.set('toDate', toDate);
      const res = await fetch(`/api/creator/finance?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as CreatorFinanceResponse;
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

  const s = data?.summary;
  const transactions = data?.transactions ?? [];

  return (
    <div className="space-y-5">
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

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Gross Earnings ({mode})</div>
          <div className="text-lg font-bold text-foreground mt-1">{formatPaise(s?.grossEarningsPaise)}</div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Platform Fees Deducted</div>
          <div className="text-lg font-bold text-foreground mt-1">{formatPaise(s?.platformFeesDeductedPaise)}</div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">TDS / Deductions</div>
          <div className="text-lg font-bold text-foreground mt-1">{formatPaise(s?.tdsDeductedPaise)}</div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Net Earnings</div>
          <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {formatPaise(s?.netEarningsPaise)}
          </div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Funds on Hold</div>
          <div className="text-lg font-bold text-foreground mt-1">{formatPaise(s?.fundsOnHoldPaise)}</div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Captured · Hold Pending</div>
          <div className="text-lg font-bold text-amber-600 dark:text-amber-400 mt-1">
            {formatPaise(s?.capturedWithoutHoldPaise)}
          </div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Available for Payout</div>
          <div className="text-lg font-bold text-foreground mt-1">{formatPaise(s?.availableForPayoutPaise)}</div>
        </div>
        <div className="p-4 rounded-xl bg-card border border-border">
          <div className="text-xs text-muted-foreground">Paid Out</div>
          <div className="text-lg font-bold text-foreground mt-1">{formatPaise(s?.paidOutPaise)}</div>
        </div>
      </div>

      {tab !== 'overview' && (
        <div className="p-4 rounded-xl bg-card border border-border flex flex-wrap gap-3 items-end text-xs">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-muted-foreground mb-1">Search Booking / Brand / Receipt</label>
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
              <option value="AVAILABLE">Available</option>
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
          <div className="p-5 text-xs text-muted-foreground">Loading creator earnings...</div>
        ) : transactions.length === 0 ? (
          <div className="p-5 text-xs text-muted-foreground">No {mode.toLowerCase()} transactions found.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/30 text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Booking</th>
                <th className="p-3 font-medium">Brand Paid → Creator Earnings Breakdown</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">Receipt / Tax</th>
                <th className="p-3 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {transactions.map((tx) => (
                <tr key={tx.bookingId} className="hover:bg-muted/20">
                  <td className="p-3">
                    <div className="font-semibold text-foreground">{tx.itemTitle}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {tx.brandName} · {tx.bookingId.slice(0, 18)}…
                    </div>
                  </td>
                  <td className="p-3">
                    <div className="font-semibold text-foreground">
                      Net: {formatPaise(tx.creatorNetPaise)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Brand Paid {formatPaise(tx.brandPaidPaise)} (incl. brand fee &amp; GST) · Deliverable{' '}
                      {formatPaise(tx.deliverablePaise)} − Creator Fee {formatPaise(tx.creatorFeePaise)}
                    </div>
                  </td>
                  <td className="p-3">
                    <div className="font-medium text-foreground">{tx.paymentStatus}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {tx.holdOrSettlementStatus === 'CAPTURED_NO_ROUTE'
                        ? 'Payment captured · Funds hold pending'
                        : tx.earningStatus}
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
                      <span className="text-muted-foreground">Pending capture</span>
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
            Page {data.page} of {Math.ceil(data.totalCount / data.pageSize)}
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
        <div className="p-4 rounded-xl bg-card border border-border space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground">Timeline · {selected.bookingId}</span>
            <button type="button" onClick={() => setSelected(null)} className="underline">
              Close
            </button>
          </div>
          {selected.events.map((ev, idx) => (
            <div key={idx} className="p-2 rounded border border-border bg-muted/20 flex justify-between">
              <span>{ev.label}</span>
              <span className="font-semibold">{formatPaise(ev.amountPaise)}</span>
            </div>
          ))}
          <Link href="/creator/offers" className="inline-block underline font-semibold text-primary">
            Back to Offers →
          </Link>
        </div>
      )}
    </div>
  );
}
