'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

export interface FinanceApprovalRecord {
  requestId: string;
  actionType: 'REFUND' | 'RELEASE' | 'PAYOUT';
  bookingId: string;
  paymentId: string | null;
  amountPaise: string;
  currency: string;
  requestedByStaffId: string;
  requestedByName: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'BLOCKED';
  version: number;
  reason: string;
  maskedDestination: string | null;
  capabilityStatus: 'AVAILABLE' | 'CAPABILITY_PENDING';
  capabilityDetail: string;
  createdAt: string;
  history: Array<{
    id: string;
    decision: string;
    actorStaffId: string;
    reason: string;
    createdAt: string;
  }>;
}

function formatMoney(paiseStr: string, currency = 'INR') {
  const n = Number(paiseStr || '0');
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${symbol}${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function FinanceApprovalsView({
  context,
  items,
}: {
  context: AuthenticatedAdminContext;
  items: FinanceApprovalRecord[];
}) {
  const router = useRouter();
  const [modalReq, setModalReq] = useState<{
    req: FinanceApprovalRecord;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const canApprove = context.permissions.includes('finance:approve');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!modalReq) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/ops/finance/approvals/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: modalReq.req.requestId,
          decision: modalReq.decision,
          reason,
          expectedVersion: modalReq.req.version,
          expectedAmountPaise: modalReq.req.amountPaise,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.code === 'STEP_UP_REQUIRED' || json.errorCode === 'step_up_required') {
          throw new Error('Step-up passkey verification is required. Click "Step-Up" in the top bar first.');
        }
        throw new Error(json.error || 'Decision failed.');
      }
      setModalReq(null);
      setReason('');
      setMessage(`Request ${json.requestId} ${json.status}.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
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
            No pending or historical refund, release, or payout approval requests.
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {items.map((req) => {
              const isMaker = req.requestedByStaffId === context.staff.id;
              return (
                <div key={req.requestId} className="p-5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-violet-300">{req.requestId}</span>
                      <span className="rounded bg-white/10 px-2 py-0.5 font-semibold">{req.actionType}</span>
                      <span className="font-mono font-semibold text-emerald-300">
                        {formatMoney(req.amountPaise, req.currency)}
                      </span>
                      <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] font-semibold">
                        {req.status} (v{req.version})
                      </span>
                      {req.capabilityStatus !== 'AVAILABLE' && (
                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                          {req.capabilityStatus}
                        </span>
                      )}
                    </div>

                    {canApprove && req.status === 'PENDING' && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={isMaker || req.capabilityStatus !== 'AVAILABLE'}
                          title={
                            isMaker
                              ? 'Maker-checker policy: requester cannot approve own request'
                              : req.capabilityStatus !== 'AVAILABLE'
                              ? req.capabilityDetail
                              : 'Approve financial request'
                          }
                          onClick={() => {
                            setError(null);
                            setModalReq({ req, decision: 'APPROVE' });
                          }}
                          className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-emerald-200 disabled:opacity-40"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={isMaker}
                          onClick={() => {
                            setError(null);
                            setModalReq({ req, decision: 'REJECT' });
                          }}
                          className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-rose-200 disabled:opacity-40"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                  <p style={{ color: 'var(--text-secondary)' }}>
                    Requester: <strong>{req.requestedByName}</strong> · Booking:{' '}
                    <Link
                      href={`/marketplace/bookings/${encodeURIComponent(req.bookingId)}`}
                      className="font-mono text-sky-300 hover:underline"
                    >
                      {req.bookingId}
                    </Link>
                    {req.maskedDestination ? ` · Destination: ${req.maskedDestination}` : ''}
                  </p>
                  <p>{req.reason}</p>
                  {req.capabilityStatus !== 'AVAILABLE' && (
                    <p className="text-amber-300">Capability Blocker: {req.capabilityDetail}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {modalReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">
              {modalReq.decision} {modalReq.req.actionType} ({formatMoney(modalReq.req.amountPaise, modalReq.req.currency)})
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Bound to version v{modalReq.req.version} and exact amount {modalReq.req.amountPaise} paise. Step-up passkey required.
            </p>
            <textarea
              required
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="Enter approval/rejection rationale (min 5 chars)…"
              className="w-full rounded-lg border p-2.5 text-sm outline-none"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            />
            {error && <p className="text-xs text-rose-400">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalReq(null)}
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
                {busy ? 'Submitting…' : 'Confirm Decision'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
