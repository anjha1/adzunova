'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';
import type { SupportTicketItem } from './support-tickets-view';

export interface SupportTicketDetail extends SupportTicketItem {
  internalNotes: Array<{
    id: string;
    actorStaffId: string;
    actorName: string;
    note: string;
    createdAt: string;
  }>;
  replies: Array<{
    id: string;
    clientReplyId?: string;
    actorStaffId: string;
    actorName: string;
    body: string;
    deliveryStatus:
      | 'QUEUED'
      | 'ACCEPTED_BY_PROVIDER'
      | 'DELIVERED'
      | 'FAILED'
      | 'DELIVERY_UNAVAILABLE';
    recipientMasked?: string | null;
    providerMessageId?: string | null;
    transport?: string | null;
    errorDetail?: string | null;
    createdAt: string;
  }>;
  history: Array<{
    id: string;
    action: string;
    actorStaffId: string;
    actorName: string;
    reason: string | null;
    createdAt: string;
  }>;
}

export function SupportTicketDetailView({
  context,
  ticket: initialTicket,
}: {
  context: AuthenticatedAdminContext;
  ticket: SupportTicketDetail;
}) {
  const router = useRouter();
  const [ticket, setTicket] = useState(initialTicket);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [replyText, setReplyText] = useState('');
  const [reason, setReason] = useState('');

  const canWrite = context.permissions.includes('support:write');

  async function runAction(payload: Record<string, unknown>, okMsg: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/ops/support/tickets/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: ticket.ticketId, ...payload }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Support action failed.');
      setTicket(json);
      setMessage(okMsg);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update ticket.');
    } finally {
      setBusy(false);
    }
  }

  function onAddNote(e: FormEvent) {
    e.preventDefault();
    runAction({ action: 'ADD_NOTE', note }, 'Internal note saved.').then(() => setNote(''));
  }

  function onReply(e: FormEvent) {
    e.preventDefault();
    const clientReplyId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `cr_${Date.now()}`;
    runAction({ action: 'REPLY', replyText, clientReplyId }, 'Participant reply processed.').then(() =>
      setReplyText('')
    );
  }

  return (
    <div className="space-y-6">
      <div
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold">{ticket.ticketId}</h1>
              <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
                {ticket.status}
              </span>
              <span className="rounded-full border px-2.5 py-0.5 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                {ticket.priority}
              </span>
            </div>
            <p className="text-sm font-medium">{ticket.subject}</p>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Category: {ticket.category} · Owner: {ticket.assignedToName ?? 'Unassigned'}
              {ticket.linkedBookingId && (
                <>
                  {' '}
                  · Booking:{' '}
                  <Link
                    href={`/marketplace/bookings/${encodeURIComponent(ticket.linkedBookingId)}`}
                    className="text-violet-700 hover:underline dark:text-violet-300"
                  >
                    {ticket.linkedBookingId}
                  </Link>
                </>
              )}
            </p>
          </div>

          {canWrite && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction({ action: 'CLAIM' }, 'Ticket claimed.')}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Claim Ticket
              </button>
              {ticket.status !== 'RESOLVED' ? (
                <>
                  <button
                    type="button"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => runAction({ action: 'ESCALATE', reason }, 'Ticket escalated.')}
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300 disabled:opacity-40"
                  >
                    Escalate
                  </button>
                  <button
                    type="button"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => runAction({ action: 'RESOLVE', reason }, 'Ticket resolved.')}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
                  >
                    Resolve
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy || reason.trim().length < 3}
                  onClick={() => runAction({ action: 'REOPEN', reason }, 'Ticket reopened.')}
                  className="rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Reopen
                </button>
              )}
            </div>
          )}
        </div>

        {canWrite && (
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason required for Escalate / Resolve / Reopen…"
            className="w-full rounded-lg border px-3 py-1.5 text-xs outline-none"
            style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
          />
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-200">
            {error}
          </div>
        )}
        {message && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-200">
            {message}
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section
          className="rounded-2xl border p-5 space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Internal Staff Notes</h2>
          <ul className="space-y-2 text-xs">
            {ticket.internalNotes.map((n) => (
              <li key={n.id} className="rounded-lg border p-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="font-medium">
                  {n.actorName} · <span style={{ color: 'var(--text-secondary)' }}>{new Date(n.createdAt).toLocaleString()}</span>
                </div>
                <p className="mt-1">{n.note}</p>
              </li>
            ))}
          </ul>
          {canWrite && (
            <form onSubmit={onAddNote} className="flex gap-2">
              <input
                required
                minLength={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add internal note…"
                className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Save Note
              </button>
            </form>
          )}
        </section>

        <section
          className="rounded-2xl border p-5 space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Participant Replies</h2>
          <ul className="space-y-2 text-xs">
            {ticket.replies.length === 0 ? (
              <li style={{ color: 'var(--text-secondary)' }}>No replies recorded yet.</li>
            ) : (
              ticket.replies.map((r) => (
                <li key={r.id} className="rounded-lg border p-2.5 space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                    <span>
                      {r.actorName}
                      {r.recipientMasked ? ` → ${r.recipientMasked}` : ''}
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        r.deliveryStatus === 'DELIVERED' || r.deliveryStatus === 'ACCEPTED_BY_PROVIDER'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : r.deliveryStatus === 'FAILED'
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {r.deliveryStatus.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p>{r.body}</p>
                  {r.errorDetail && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-300">{r.errorDetail}</p>
                  )}
                  {canWrite && (r.deliveryStatus === 'FAILED' || r.deliveryStatus === 'DELIVERY_UNAVAILABLE') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runAction({ action: 'RETRY_REPLY', replyId: r.id }, 'Delivery retry attempted.')}
                      className="mt-1 rounded border px-2 py-0.5 text-[11px] font-medium"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      Retry Delivery
                    </button>
                  )}
                </li>
              ))
            )}
          </ul>
          {canWrite && (
            <form onSubmit={onReply} className="flex gap-2">
              <input
                required
                minLength={3}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Record participant reply…"
                className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white"
              >
                Record Reply
              </button>
            </form>
          )}
        </section>
      </div>

      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Ticket History</h2>
        <ul className="space-y-2 text-xs">
          {ticket.history.map((h) => (
            <li key={h.id} className="border-b pb-2 last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex justify-between">
                <span className="font-medium">{h.action}</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {h.actorName} · {new Date(h.createdAt).toLocaleString()}
                </span>
              </div>
              {h.reason && <p style={{ color: 'var(--text-secondary)' }}>{h.reason}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
