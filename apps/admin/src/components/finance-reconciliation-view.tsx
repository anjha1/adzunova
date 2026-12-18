'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

export interface ReconciliationItemRecord {
  itemId: string;
  bookingId: string | null;
  attemptId: string | null;
  exceptionType: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  expectedState: string;
  observedState: string;
  discrepancyReason: string | null;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  lastCheckedAt: string;
  history: Array<{
    id: string;
    action: string;
    actorStaffId: string;
    reason: string | null;
    createdAt: string;
  }>;
}

export function FinanceReconciliationView({
  context,
  items,
}: {
  context: AuthenticatedAdminContext;
  items: ReconciliationItemRecord[];
}) {
  const router = useRouter();
  const [modalItem, setModalItem] = useState<{
    itemId: string;
    action: 'RECHECK' | 'ACKNOWLEDGE' | 'RESOLVE';
  } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const canReconcile = context.permissions.includes('finance:reconcile');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!modalItem) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/ops/finance/reconciliation/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId: modalItem.itemId,
          action: modalItem.action,
          reason,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Reconciliation action failed.');
      }
      setModalItem(null);
      setReason('');
      setMessage(`Reconciliation item ${json.itemId} updated (${json.status}).`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {message && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {message}
        </div>
      )}

      <div
        className="rounded-2xl border overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {items.length === 0 ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            No reconciliation exceptions recorded.
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {items.map((item) => (
              <div key={item.itemId} className="p-5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-violet-300">{item.itemId}</span>
                    <span className="rounded bg-white/10 px-2 py-0.5 font-medium">{item.exceptionType}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        item.status === 'RESOLVED'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : item.status === 'ACKNOWLEDGED'
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                  {canReconcile && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setModalItem({ itemId: item.itemId, action: 'RECHECK' });
                        }}
                        className="rounded border px-2.5 py-1 hover:bg-white/5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Recheck
                      </button>
                      {item.status === 'OPEN' && (
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setModalItem({ itemId: item.itemId, action: 'ACKNOWLEDGE' });
                          }}
                          className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-sky-200"
                        >
                          Acknowledge
                        </button>
                      )}
                      {item.status !== 'RESOLVED' && (
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setModalItem({ itemId: item.itemId, action: 'RESOLVE' });
                          }}
                          className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-emerald-200"
                        >
                          Resolve
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <p>
                  Expected: <strong>{item.expectedState}</strong> · Observed:{' '}
                  <strong className="text-amber-300">{item.observedState}</strong>
                </p>
                <p style={{ color: 'var(--text-secondary)' }}>
                  {item.discrepancyReason ?? 'No discrepancy detail'} ·{' '}
                  {item.bookingId && (
                    <Link
                      href={`/marketplace/bookings/${encodeURIComponent(item.bookingId)}`}
                      className="text-sky-300 hover:underline"
                    >
                      Booking {item.bookingId}
                    </Link>
                  )}
                  {item.attemptId && (
                    <>
                      {' '}
                      ·{' '}
                      <Link
                        href={`/finance/payments/${encodeURIComponent(item.attemptId)}`}
                        className="text-violet-300 hover:underline"
                      >
                        Payment {item.attemptId}
                      </Link>
                    </>
                  )}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {modalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">Reconciliation: {modalItem.action}</h3>
            <textarea
              required
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="Enter reconciliation finding or disposition reason (min 5 chars)…"
              className="w-full rounded-lg border p-2.5 text-sm outline-none"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            />
            {error && <p className="text-xs text-rose-400">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalItem(null)}
                className="rounded-lg border px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Submit'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
