'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';

export interface BookingDirectoryItem {
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  itemTitle: string;
  status: string;
  agreementStatus: string | null;
  paymentStatus: string | null;
  fundsProtectionStatus: string | null;
  quotedTotalPaise: string;
  capturedAmountPaise: string | null;
  creatorNetPaise: string;
  currency: string;
  lastActivityAt: string;
  createdAt: string;
}

interface BookingsDirectoryViewProps {
  items: BookingDirectoryItem[];
  total: number;
  page: number;
  limit: number;
  initialFilters: {
    q: string;
    status: string;
    brandId: string;
    creatorId: string;
    dateFrom: string;
    dateTo: string;
    sort: string;
  };
}

function formatMoney(paiseStr: string | null, currency = 'INR') {
  if (paiseStr === null) return '—';
  const n = Number(paiseStr || '0');
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${symbol}${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function BookingsDirectoryView({
  items,
  total,
  page,
  limit,
  initialFilters,
}: BookingsDirectoryViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [q, setQ] = useState(initialFilters.q);
  const [status, setStatus] = useState(initialFilters.status);
  const [brandId, setBrandId] = useState(initialFilters.brandId);
  const [creatorId, setCreatorId] = useState(initialFilters.creatorId);
  const [dateFrom, setDateFrom] = useState(initialFilters.dateFrom);
  const [dateTo, setDateTo] = useState(initialFilters.dateTo);
  const [sort, setSort] = useState(initialFilters.sort || 'updated_desc');

  const navigateWithFilters = (nextPage = 1) => {
    const params = new URLSearchParams(searchParams.toString());
    const setOrDel = (k: string, v: string) => {
      if (v.trim()) params.set(k, v.trim());
      else params.delete(k);
    };
    setOrDel('q', q);
    setOrDel('status', status);
    setOrDel('brandId', brandId);
    setOrDel('creatorId', creatorId);
    setOrDel('dateFrom', dateFrom);
    setOrDel('dateTo', dateTo);
    setOrDel('sort', sort);
    params.set('page', String(nextPage));
    router.push(`/marketplace/bookings?${params.toString()}`);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    navigateWithFilters(1);
  };

  const handleReset = () => {
    setQ('');
    setStatus('');
    setBrandId('');
    setCreatorId('');
    setDateFrom('');
    setDateTo('');
    setSort('updated_desc');
    router.push('/marketplace/bookings');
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
          placeholder="Search booking ID, brand, creator, deliverable…"
          className="rounded-lg border px-3 py-2 text-sm outline-none lg:col-span-2"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Booking Stages</option>
          <option value="REQUESTED">REQUESTED</option>
          <option value="COUNTERED">COUNTERED</option>
          <option value="ACCEPTED">ACCEPTED</option>
          <option value="AGREEMENT_PENDING">AGREEMENT_PENDING</option>
          <option value="PAYMENT_PENDING">PAYMENT_PENDING</option>
          <option value="FUNDS_SECURED">FUNDS_SECURED</option>
          <option value="IN_PROGRESS">IN_PROGRESS</option>
          <option value="COMPLETED">COMPLETED</option>
          <option value="RELEASED">RELEASED</option>
          <option value="SETTLED">SETTLED</option>
          <option value="CANCELLED">CANCELLED</option>
          <option value="REFUNDED">REFUNDED</option>
        </select>

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          title="Created from"
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />

        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          title="Created to"
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />

        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-500"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Reset
          </button>
        </div>
      </form>

      {(brandId || creatorId) && (
        <div className="flex items-center gap-2 text-xs">
          <span style={{ color: 'var(--text-secondary)' }}>Scoped filters:</span>
          {brandId && (
            <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-violet-200">
              Brand: {brandId}
            </span>
          )}
          {creatorId && (
            <span className="rounded-full bg-sky-500/20 px-2.5 py-0.5 text-sky-200">
              Creator: {creatorId}
            </span>
          )}
        </div>
      )}

      <div
        className="rounded-2xl border overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {items.length === 0 ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            No bookings matched your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Booking</th>
                  <th className="px-4 py-3 font-medium">Brand &amp; Creator</th>
                  <th className="px-4 py-3 font-medium">Deal Stage</th>
                  <th className="px-4 py-3 font-medium">Amounts</th>
                  <th className="px-4 py-3 font-medium">Payment / Hold</th>
                  <th className="px-4 py-3 font-medium">Last Activity</th>
                  <th className="px-4 py-3 font-medium text-right">Explore</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.bookingId} className="border-b last:border-0 hover:bg-white/5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-4 py-3">
                      <Link
                        href={`/marketplace/bookings/${encodeURIComponent(item.bookingId)}`}
                        className="font-mono text-xs font-semibold text-violet-300 hover:underline"
                      >
                        {item.bookingId}
                      </Link>
                      <div className="text-xs font-medium mt-0.5">{item.itemTitle}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>
                        Brand:{' '}
                        <Link href={`/brands/${item.brandId}`} className="text-violet-300 hover:underline">
                          {item.brandName}
                        </Link>
                      </div>
                      <div className="mt-0.5">
                        Creator:{' '}
                        <Link href={`/creators/${item.creatorId}`} className="text-sky-300 hover:underline">
                          {item.creatorName}
                        </Link>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                        {item.status}
                      </span>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        Agreement: {item.agreementStatus ?? 'Missing'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>
                        <span style={{ color: 'var(--text-secondary)' }}>Quoted total: </span>
                        <strong>{formatMoney(item.quotedTotalPaise, item.currency)}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-secondary)' }}>Captured: </span>
                        <span>{formatMoney(item.capturedAmountPaise, item.currency)}</span>
                      </div>
                      <div>
                        <span style={{ color: 'var(--text-secondary)' }}>Creator earnings: </span>
                        <span>{formatMoney(item.creatorNetPaise, item.currency)}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>{item.paymentStatus ?? 'No attempts'}</div>
                      {item.fundsProtectionStatus && (
                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          Hold: {item.fundsProtectionStatus}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                      {new Date(item.lastActivityAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/marketplace/bookings/${encodeURIComponent(item.bookingId)}`}
                        className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:bg-white/10"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Investigate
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
          Showing page {page} of {totalPages} ({total} total bookings)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => navigateWithFilters(page - 1)}
            className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => navigateWithFilters(page + 1)}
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
