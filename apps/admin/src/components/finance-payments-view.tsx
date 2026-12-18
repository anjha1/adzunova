'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';

export interface PaymentDirectoryItem {
  attemptId: string;
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  quotedTotalPaise: string;
  amountPaise: string;
  currency: string;
  mode: 'test' | 'live';
  status: string;
  fundsProtectionStatus: string | null;
  deliveryEligible: boolean;
  settlementStatus: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  receiptNumber: string | null;
  createdAt: string;
}

function formatMoney(paiseStr: string | null, currency = 'INR') {
  if (paiseStr === null) return 'Unavailable';
  const n = Number(paiseStr || '0');
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${symbol}${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function FinancePaymentsView({
  items,
  total,
  page,
  limit,
  initialFilters,
}: {
  items: PaymentDirectoryItem[];
  total: number;
  page: number;
  limit: number;
  initialFilters: {
    q: string;
    status: string;
    fundsProtectionStatus: string;
    mode: string;
    dateFrom: string;
    dateTo: string;
  };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [q, setQ] = useState(initialFilters.q);
  const [status, setStatus] = useState(initialFilters.status);
  const [fundsProtectionStatus, setFundsProtectionStatus] = useState(initialFilters.fundsProtectionStatus);
  const [mode, setMode] = useState(initialFilters.mode);
  const [dateFrom, setDateFrom] = useState(initialFilters.dateFrom);
  const [dateTo, setDateTo] = useState(initialFilters.dateTo);

  const navigate = (nextPage = 1) => {
    const params = new URLSearchParams(searchParams.toString());
    const setOrDel = (k: string, v: string) => {
      if (v.trim()) params.set(k, v.trim());
      else params.delete(k);
    };
    setOrDel('q', q);
    setOrDel('status', status);
    setOrDel('fundsProtectionStatus', fundsProtectionStatus);
    setOrDel('mode', mode);
    setOrDel('dateFrom', dateFrom);
    setOrDel('dateTo', dateTo);
    params.set('page', String(nextPage));
    router.push(`/finance/payments?${params.toString()}`);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    navigate(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSubmit}
        className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2 lg:grid-cols-6"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search booking, attempt, order_*, pay_*…"
          className="rounded-lg border px-3 py-2 text-sm outline-none lg:col-span-2"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Payment States</option>
          <option value="INITIATED">INITIATED</option>
          <option value="VERIFICATION_PENDING">VERIFICATION_PENDING</option>
          <option value="CAPTURED_NO_ROUTE">CAPTURED_NO_ROUTE</option>
          <option value="CAPTURED">CAPTURED</option>
          <option value="FAILED">FAILED</option>
        </select>

        <select
          value={fundsProtectionStatus}
          onChange={(e) => setFundsProtectionStatus(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Protection States</option>
          <option value="HELD">HELD</option>
          <option value="PENDING_ROUTE">PENDING_ROUTE</option>
          <option value="RELEASED">RELEASED</option>
        </select>

        <select
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">Test &amp; Live</option>
          <option value="test">Test Mode</option>
          <option value="live">Live Mode</option>
        </select>

        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-500"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={() => {
              setQ('');
              setStatus('');
              setFundsProtectionStatus('');
              setMode('');
              setDateFrom('');
              setDateTo('');
              router.push('/finance/payments');
            }}
            className="rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Reset
          </button>
        </div>
      </form>

      <div
        className="rounded-2xl border overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {items.length === 0 ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            No payment attempts matched your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Payment / Booking</th>
                  <th className="px-4 py-3 font-medium">Provider Refs</th>
                  <th className="px-4 py-3 font-medium">Amount / Mode</th>
                  <th className="px-4 py-3 font-medium">Capture / Protection</th>
                  <th className="px-4 py-3 font-medium">Delivery / Settlement</th>
                  <th className="px-4 py-3 font-medium text-right">Trace</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.attemptId} className="border-b last:border-0 hover:bg-white/5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-4 py-3">
                      <Link
                        href={`/finance/payments/${encodeURIComponent(item.attemptId)}`}
                        className="font-mono text-xs font-semibold text-violet-300 hover:underline"
                      >
                        {item.attemptId}
                      </Link>
                      <div className="text-xs mt-0.5">
                        Booking:{' '}
                        <Link
                          href={`/marketplace/bookings/${encodeURIComponent(item.bookingId)}`}
                          className="font-mono text-sky-300 hover:underline"
                        >
                          {item.bookingId}
                        </Link>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      <div>Order: {item.providerOrderId ?? 'Unavailable'}</div>
                      <div>Pay: {item.providerPaymentId ?? 'Unavailable'}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-semibold">{formatMoney(item.amountPaise, item.currency)}</div>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase">
                        {item.mode}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                        {item.status}
                      </span>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        Hold: {item.fundsProtectionStatus ?? 'Pending / Unavailable'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>Delivery: {item.deliveryEligible ? 'Eligible' : 'Locked'}</div>
                      <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        Settlement: {item.settlementStatus ?? 'Pending'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/finance/payments/${encodeURIComponent(item.attemptId)}`}
                        className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:bg-white/10"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Inspect
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span>
          Showing page {page} of {totalPages} ({total} total payments)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => navigate(page - 1)}
            className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => navigate(page + 1)}
            className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
