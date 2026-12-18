'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { LedgerEntryRecord } from '@/components/finance-payment-detail-view';

function formatMoney(paiseStr: string, currency = 'INR') {
  const n = Number(paiseStr || '0');
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${symbol}${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function FinanceLedgerView({
  items,
  total,
  page,
  limit,
  initialFilters,
}: {
  items: LedgerEntryRecord[];
  total: number;
  page: number;
  limit: number;
  initialFilters: { q: string; bookingId: string; accountCode: string };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [q, setQ] = useState(initialFilters.q);
  const [bookingId, setBookingId] = useState(initialFilters.bookingId);
  const [accountCode, setAccountCode] = useState(initialFilters.accountCode);

  const navigate = (nextPage = 1) => {
    const params = new URLSearchParams(searchParams.toString());
    const setOrDel = (k: string, v: string) => {
      if (v.trim()) params.set(k, v.trim());
      else params.delete(k);
    };
    setOrDel('q', q);
    setOrDel('bookingId', bookingId);
    setOrDel('accountCode', accountCode);
    params.set('page', String(nextPage));
    router.push(`/finance/ledger?${params.toString()}`);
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
        className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search entry ID, event type, reason…"
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />
        <input
          type="text"
          value={bookingId}
          onChange={(e) => setBookingId(e.target.value)}
          placeholder="Booking ID (bkg_*)"
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />
        <input
          type="text"
          value={accountCode}
          onChange={(e) => setAccountCode(e.target.value)}
          placeholder="Account (e.g. ESCROW_HELD)"
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />
        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={() => {
              setQ('');
              setBookingId('');
              setAccountCode('');
              router.push('/finance/ledger');
            }}
            className="rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Reset
          </button>
        </div>
      </form>

      <div className="space-y-3">
        {items.length === 0 ? (
          <div
            className="rounded-2xl border p-8 text-center text-sm"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            No posted ledger entries matched your filters.
          </div>
        ) : (
          items.map((entry) => (
            <div
              key={entry.entryId}
              className="rounded-2xl border p-4 space-y-2.5 text-xs"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-violet-300">{entry.entryId}</span>
                  <span className="rounded bg-white/10 px-2 py-0.5 font-medium">{entry.eventType}</span>
                  {entry.bookingId && (
                    <Link
                      href={`/marketplace/bookings/${encodeURIComponent(entry.bookingId)}`}
                      className="font-mono text-sky-300 hover:underline"
                    >
                      {entry.bookingId}
                    </Link>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className={entry.balanced ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                    {entry.balanced ? 'BALANCED' : 'UNBALANCED'}
                  </span>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {new Date(entry.createdAt).toLocaleString()}
                  </span>
                </div>
              </div>
              <p style={{ color: 'var(--text-secondary)' }}>{entry.reason}</p>
              <div className="grid gap-1.5 sm:grid-cols-2 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                {entry.lines.map((l, idx) => (
                  <div key={idx} className="flex justify-between font-mono text-[11px]">
                    <span>
                      {l.direction} · {l.accountCode} ({l.ownerType}:{l.ownerId})
                    </span>
                    <span>{formatMoney(l.amountPaise, entry.currency)}</span>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span>
          Page {page} of {totalPages} ({total} posted entries)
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
