'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

export interface DisputeQueueItem {
  disputeId: string;
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  category: string;
  status: string;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  proposedOutcome: string | null;
  financeApprovalRequestId: string | null;
  lastActivityAt: string;
  createdAt: string;
}

export function DisputesQueueView({
  initialItems,
  total,
  page,
  limit,
  filters,
  currentStaffId,
}: {
  initialItems: DisputeQueueItem[];
  total: number;
  page: number;
  limit: number;
  filters: { q: string; status: string; category: string; assignee: string; bookingId: string };
  currentStaffId: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState(filters.q);
  const [status, setStatus] = useState(filters.status);
  const [category, setCategory] = useState(filters.category);
  const [assignee, setAssignee] = useState(filters.assignee);

  function applyFilters(nextPage = 1, override?: Partial<typeof filters>) {
    const sp = new URLSearchParams();
    const qv = override?.q ?? q;
    const sv = override?.status ?? status;
    const cv = override?.category ?? category;
    const av = override?.assignee ?? assignee;
    const bv = override?.bookingId ?? filters.bookingId;
    if (qv.trim()) sp.set('q', qv.trim());
    if (sv) sp.set('status', sv);
    if (cv) sp.set('category', cv);
    if (av) sp.set('assignee', av);
    if (bv) sp.set('bookingId', bv);
    if (nextPage > 1) sp.set('page', String(nextPage));
    router.push(`/trust/disputes${sp.toString() ? `?${sp.toString()}` : ''}`);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    applyFilters(1);
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Disputes Queue</h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Case-scoped dispute review, maker-checker resolution, and Finance Approvals handoff.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              setAssignee(currentStaffId);
              applyFilters(1, { assignee: currentStaffId });
            }}
            className={`rounded-lg border px-3 py-1.5 font-medium ${
              assignee === currentStaffId ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300' : ''
            }`}
            style={assignee !== currentStaffId ? { borderColor: 'var(--border-subtle)' } : undefined}
          >
            Assigned to Me
          </button>
          <button
            type="button"
            onClick={() => {
              setAssignee('UNASSIGNED');
              applyFilters(1, { assignee: 'UNASSIGNED' });
            }}
            className={`rounded-lg border px-3 py-1.5 font-medium ${
              assignee === 'UNASSIGNED' ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300' : ''
            }`}
            style={assignee !== 'UNASSIGNED' ? { borderColor: 'var(--border-subtle)' } : undefined}
          >
            Unassigned
          </button>
          <button
            type="button"
            onClick={() => {
              setQ('');
              setStatus('');
              setCategory('');
              setAssignee('');
              router.push('/trust/disputes');
            }}
            className="rounded-lg border px-3 py-1.5 font-medium"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Reset
          </button>
        </div>
      </div>

      <form
        onSubmit={onSubmit}
        className="grid gap-3 rounded-2xl border p-4 md:grid-cols-5"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search dispute ID, booking, brand, creator…"
          className="md:col-span-2 rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Statuses</option>
          <option value="OPEN">OPEN</option>
          <option value="UNDER_REVIEW">UNDER_REVIEW</option>
          <option value="RESOLVED_RELEASE">RESOLVED_RELEASE</option>
          <option value="RESOLVED_REFUND">RESOLVED_REFUND</option>
          <option value="RESOLVED_PARTIAL_REFUND">RESOLVED_PARTIAL_REFUND</option>
          <option value="DISMISSED">DISMISSED</option>
        </select>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Categories</option>
          <option value="DELIVERABLE_DISPUTE">Deliverable Dispute</option>
          <option value="PAYMENT_DISPUTE">Payment Dispute</option>
          <option value="TIMELINE_BREACH">Timeline Breach</option>
          <option value="SCOPE_DISAGREEMENT">Scope Disagreement</option>
        </select>
        <button
          type="submit"
          className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500"
        >
          Apply Filters
        </button>
      </form>

      <div
        className="overflow-x-auto rounded-2xl border"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
              <th className="px-4 py-3 font-medium">Dispute / Booking</th>
              <th className="px-4 py-3 font-medium">Parties</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Owner</th>
              <th className="px-4 py-3 font-medium">Finance Handoff</th>
              <th className="px-4 py-3 font-medium">Last Activity</th>
            </tr>
          </thead>
          <tbody>
            {initialItems.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center" style={{ color: 'var(--text-secondary)' }}>
                  No disputes match the current filters.
                </td>
              </tr>
            ) : (
              initialItems.map((item) => (
                <tr key={item.disputeId} className="border-b last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                  <td className="px-4 py-3">
                    <Link
                      href={`/trust/disputes/${encodeURIComponent(item.disputeId)}`}
                      className="font-semibold text-violet-700 hover:underline dark:text-violet-300"
                    >
                      {item.disputeId}
                    </Link>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      <Link href={`/marketplace/bookings/${encodeURIComponent(item.bookingId)}`} className="hover:underline">
                        {item.bookingId}
                      </Link>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div>{item.brandName}</div>
                    <div style={{ color: 'var(--text-secondary)' }}>vs {item.creatorName}</div>
                  </td>
                  <td className="px-4 py-3">{item.category}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-violet-500/15 px-2 py-0.5 font-medium text-violet-700 dark:text-violet-300">
                      {item.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">{item.assignedToName ?? 'Unassigned'}</td>
                  <td className="px-4 py-3">
                    {item.financeApprovalRequestId ? (
                      <Link href="/finance/approvals" className="text-emerald-700 hover:underline dark:text-emerald-300">
                        {item.financeApprovalRequestId}
                      </Link>
                    ) : item.proposedOutcome ? (
                      <span className="text-amber-700 dark:text-amber-300">Proposed: {item.proposedOutcome}</span>
                    ) : (
                      <span style={{ color: 'var(--text-secondary)' }}>—</span>
                    )}
                  </td>
                  <td className="px-4 py-3" style={{ color: 'var(--text-secondary)' }}>
                    {new Date(item.lastActivityAt).toLocaleString()}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span>
          Showing page {page} of {totalPages} ({total} total disputes)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => applyFilters(page - 1)}
            className="rounded-lg border px-3 py-1 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => applyFilters(page + 1)}
            className="rounded-lg border px-3 py-1 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
