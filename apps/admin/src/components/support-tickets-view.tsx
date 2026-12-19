'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

export interface SupportTicketItem {
  ticketId: string;
  category: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  status: 'OPEN' | 'IN_PROGRESS' | 'ESCALATED' | 'RESOLVED';
  subject: string;
  linkedBookingId: string | null;
  linkedBrandId: string | null;
  linkedCreatorId: string | null;
  linkedDisputeId: string | null;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  lastActivityAt: string;
  createdAt: string;
}

export function SupportTicketsView({
  initialItems,
  total,
  page,
  limit,
  filters,
}: {
  initialItems: SupportTicketItem[];
  total: number;
  page: number;
  limit: number;
  filters: { view: 'all' | 'assigned' | 'unassigned'; status: string; q: string };
}) {
  const router = useRouter();
  const [q, setQ] = useState(filters.q);
  const [status, setStatus] = useState(filters.status);

  function pushUrl(nextPage = 1, override?: Partial<typeof filters>) {
    const sp = new URLSearchParams();
    const view = override?.view ?? filters.view;
    const sv = override?.status ?? status;
    const qv = override?.q ?? q;
    if (view && view !== 'all') sp.set('view', view);
    if (sv) sp.set('status', sv);
    if (qv.trim()) sp.set('q', qv.trim());
    if (nextPage > 1) sp.set('page', String(nextPage));
    router.push(`/support/tickets${sp.toString() ? `?${sp.toString()}` : ''}`);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    pushUrl(1);
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Support Tickets</h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Booking escalations, participant support cases, and internal triage notes.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {(['all', 'assigned', 'unassigned'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => pushUrl(1, { view: v })}
              className={`rounded-lg border px-3 py-1.5 font-medium capitalize ${
                filters.view === v
                  ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300'
                  : ''
              }`}
              style={filters.view !== v ? { borderColor: 'var(--border-subtle)' } : undefined}
            >
              {v === 'assigned' ? 'Assigned to Me' : v}
            </button>
          ))}
        </div>
      </div>

      <form
        onSubmit={onSubmit}
        className="grid gap-3 rounded-2xl border p-4 md:grid-cols-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search ticket ID, subject, booking ID…"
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
          <option value="IN_PROGRESS">IN_PROGRESS</option>
          <option value="ESCALATED">ESCALATED</option>
          <option value="RESOLVED">RESOLVED</option>
        </select>
        <button
          type="submit"
          className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500"
        >
          Filter
        </button>
      </form>

      <div
        className="overflow-x-auto rounded-2xl border"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
              <th className="px-4 py-3 font-medium">Ticket / Subject</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Priority</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Linked Booking</th>
              <th className="px-4 py-3 font-medium">Owner</th>
              <th className="px-4 py-3 font-medium">Last Activity</th>
            </tr>
          </thead>
          <tbody>
            {initialItems.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center" style={{ color: 'var(--text-secondary)' }}>
                  No support tickets found.
                </td>
              </tr>
            ) : (
              initialItems.map((t) => (
                <tr key={t.ticketId} className="border-b last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                  <td className="px-4 py-3">
                    <Link
                      href={`/support/tickets/${encodeURIComponent(t.ticketId)}`}
                      className="font-semibold text-violet-700 hover:underline dark:text-violet-300"
                    >
                      {t.ticketId}
                    </Link>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {t.subject}
                    </div>
                  </td>
                  <td className="px-4 py-3">{t.category}</td>
                  <td className="px-4 py-3">{t.priority}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-violet-500/15 px-2 py-0.5 font-medium text-violet-700 dark:text-violet-300">
                      {t.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {t.linkedBookingId ? (
                      <Link
                        href={`/marketplace/bookings/${encodeURIComponent(t.linkedBookingId)}`}
                        className="text-sky-700 hover:underline dark:text-sky-300"
                      >
                        {t.linkedBookingId}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3">{t.assignedToName ?? 'Unassigned'}</td>
                  <td className="px-4 py-3" style={{ color: 'var(--text-secondary)' }}>
                    {new Date(t.lastActivityAt).toLocaleString()}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span>
          Page {page} of {totalPages} ({total} total tickets)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => pushUrl(page - 1)}
            className="rounded-lg border px-3 py-1 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => pushUrl(page + 1)}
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
