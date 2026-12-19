'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

export interface BookingDetailRecord {
  overview: {
    bookingId: string;
    brandId: string;
    brandName: string;
    creatorId: string;
    creatorName: string;
    itemTitle: string;
    itemKind: string;
    quantity: number;
    deliveryDate: string;
    brief: string;
    status: string;
    isFrozen: boolean;
    freezeReason: string | null;
    counterRound: number;
    revisionsUsed: number;
    feeConfigVersion: string;
    createdAt: string;
    updatedAt: string;
  };
  blocker: {
    code: string;
    headline: string;
    detail: string;
    owner: string;
    deliveryEligible: boolean;
    inconsistencies: string[];
  };
  quote: {
    basePricePaise: string;
    addonsTotalPaise: string;
    deliverableTotalPaise: string;
    brandFeePaise: string;
    taxableValuePaise: string;
    gstPaise: string;
    brandTotalPayablePaise: string;
    creatorFeePaise: string;
    creatorNetPaise: string;
    currency: string;
  };
  agreement: {
    agreementId: string;
    version: number;
    templateVersion: string;
    status: string;
    provider: string;
    brandSignedAt: string | null;
    creatorSignedAt: string | null;
    hasOriginalPdf: boolean;
    hasSignedPdf: boolean;
    pdfObjectKey: string | null;
    signedPdfObjectKey: string | null;
  } | null;
  paymentAttempts: Array<{
    attemptId: string;
    status: string;
    amountPaise: string;
    currency: string;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    fundsProtectionStatus: string | null;
    receiptAvailable: boolean;
    errorMessage: string | null;
    createdAt: string;
  }>;
  reconciliation: Array<{
    id: string;
    status: string;
    discrepancyReason: string | null;
    checkedAt: string;
  }>;
  deliverables: Array<{
    submissionId: string;
    kind: string;
    version: number;
    status: string;
    notes: string | null;
    submittedAt: string;
  }>;
  timeline: Array<{
    id: string;
    source: 'BOOKING_EVENT' | 'ADMIN_AUDIT';
    eventType: string;
    actorId: string | null;
    actorRole: string | null;
    fromStatus: string | null;
    toStatus: string | null;
    reason: string | null;
    createdAt: string;
  }>;
}

type BookingAdminAction = 'ADD_NOTE' | 'ESCALATE_SUPPORT' | 'ESCALATE_FINANCE';

function formatMoney(paiseStr: string, currency = 'INR') {
  const n = Number(paiseStr || '0');
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${symbol}${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function BookingDetailView({
  context,
  detail,
}: {
  context: AuthenticatedAdminContext;
  detail: BookingDetailRecord;
}) {
  const router = useRouter();
  const [modalAction, setModalAction] = useState<BookingAdminAction | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const canWrite = context.permissions.includes('bookings:write');
  const canReadDisputes = context.permissions.includes('disputes:read');
  const canOpenDispute = context.permissions.includes('disputes:propose');
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [disputeCategory, setDisputeCategory] = useState('DELIVERABLE_DISPUTE');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeDescription, setDisputeDescription] = useState('');

  async function handleOpenDisputeSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/ops/disputes/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: detail.overview.bookingId,
          category: disputeCategory,
          reason: disputeReason,
          description: disputeDescription,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to open dispute.');
      }
      setDisputeModalOpen(false);
      router.push(`/trust/disputes/${encodeURIComponent(json.disputeId)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open dispute.');
    } finally {
      setBusy(false);
    }
  }

  async function handleActionSubmit(e: FormEvent) {
    e.preventDefault();
    if (!modalAction) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/ops/bookings/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: detail.overview.bookingId,
          action: modalAction,
          reason,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to record booking action.');
      }
      setModalAction(null);
      setReason('');
      setMessage(`Recorded ${modalAction} on booking.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Summary & Current Blocker / Next Action */}
      <div
        className="rounded-2xl border p-5 space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-semibold text-violet-300">
                {detail.overview.status}
              </span>
              <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-xs">
                Delivery Eligible: {detail.blocker.deliveryEligible ? 'Yes' : 'No (Locked)'}
              </span>
              {detail.overview.isFrozen && (
                <span className="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-semibold text-rose-300">
                  FROZEN
                </span>
              )}
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Brand:{' '}
              <Link href={`/brands/${detail.overview.brandId}`} className="text-violet-300 hover:underline">
                {detail.overview.brandName}
              </Link>{' '}
              · Creator:{' '}
              <Link href={`/creators/${detail.overview.creatorId}`} className="text-sky-300 hover:underline">
                {detail.overview.creatorName}
              </Link>{' '}
              · Last activity: {new Date(detail.overview.updatedAt).toLocaleString()}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {canReadDisputes && (
              <Link
                href={`/trust/disputes?bookingId=${encodeURIComponent(detail.overview.bookingId)}`}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Disputes for Booking
              </Link>
            )}
            {canOpenDispute && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setDisputeModalOpen(true);
                }}
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-200"
              >
                Open Dispute
              </button>
            )}
            {canWrite && (
              <>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setModalAction('ADD_NOTE');
                }}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Add Internal Note
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setModalAction('ESCALATE_SUPPORT');
                }}
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200"
              >
                Escalate to Support
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setModalAction('ESCALATE_FINANCE');
                }}
                className="rounded-lg border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-200"
              >
                Escalate to Finance
              </button>
              </>
            )}
          </div>
        </div>

        {/* Inferred Current Blocker / Next Action */}
        <div
          className="rounded-xl border p-4"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Current Blocker / Next Action (Inferred)
            </span>
            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Responsible: <strong>{detail.blocker.owner}</strong>
            </span>
          </div>
          <p className="mt-1 text-sm font-semibold">{detail.blocker.headline}</p>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
            {detail.blocker.detail}
          </p>
          {detail.blocker.inconsistencies.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-xs text-rose-300">
              {detail.blocker.inconsistencies.map((inc, idx) => (
                <li key={idx}>{inc}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {message}
        </div>
      )}

      {/* Overview & Accepted Quote Snapshot */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div
          className="rounded-2xl border p-5 space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Overview &amp; Deliverable Brief</h2>
          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Item: </span>
              <span className="font-medium">{detail.overview.itemTitle}</span>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Kind / Qty: </span>
              <span>
                {detail.overview.itemKind} × {detail.overview.quantity}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Due Date: </span>
              <span>
                {detail.overview.deliveryDate
                  ? new Date(detail.overview.deliveryDate).toLocaleDateString()
                  : '—'}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Fee Config / Rounds: </span>
              <span>
                {detail.overview.feeConfigVersion} · {detail.overview.counterRound} counter(s)
              </span>
            </div>
          </div>
          <div className="pt-2">
            <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Brief
            </p>
            <p className="mt-1 text-xs whitespace-pre-wrap">
              {detail.overview.brief || 'No brief recorded.'}
            </p>
          </div>
        </div>

        <div
          className="rounded-2xl border p-5 space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Accepted Quote Snapshot</h2>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <dt style={{ color: 'var(--text-secondary)' }}>Base Price</dt>
            <dd className="text-right font-mono">{formatMoney(detail.quote.basePricePaise, detail.quote.currency)}</dd>
            <dt style={{ color: 'var(--text-secondary)' }}>Add-ons</dt>
            <dd className="text-right font-mono">{formatMoney(detail.quote.addonsTotalPaise, detail.quote.currency)}</dd>
            <dt style={{ color: 'var(--text-secondary)' }}>Deliverable Total</dt>
            <dd className="text-right font-mono">{formatMoney(detail.quote.deliverableTotalPaise, detail.quote.currency)}</dd>
            <dt style={{ color: 'var(--text-secondary)' }}>Brand Fee + GST</dt>
            <dd className="text-right font-mono">
              {formatMoney(detail.quote.brandFeePaise, detail.quote.currency)} +{' '}
              {formatMoney(detail.quote.gstPaise, detail.quote.currency)}
            </dd>
            <dt className="font-semibold pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              Quoted Total Payable
            </dt>
            <dd className="text-right font-mono font-semibold pt-1 border-t text-emerald-300" style={{ borderColor: 'var(--border-subtle)' }}>
              {formatMoney(detail.quote.brandTotalPayablePaise, detail.quote.currency)}
            </dd>
            <dt style={{ color: 'var(--text-secondary)' }}>Creator Fee</dt>
            <dd className="text-right font-mono">−{formatMoney(detail.quote.creatorFeePaise, detail.quote.currency)}</dd>
            <dt className="font-semibold">Creator Net Earnings (pre-TDS)</dt>
            <dd className="text-right font-mono font-semibold text-sky-300">
              {formatMoney(detail.quote.creatorNetPaise, detail.quote.currency)}
            </dd>
          </dl>
        </div>
      </section>

      {/* Agreement */}
      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Agreement &amp; Signature Readiness</h2>
        {!detail.agreement ? (
          <p className="text-xs text-amber-300">
            No active agreement record exists for this booking.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-4 text-xs">
            <div>
              <p style={{ color: 'var(--text-secondary)' }}>Agreement ID / Version</p>
              <p className="mt-1 font-mono">
                {detail.agreement.agreementId} (v{detail.agreement.version})
              </p>
            </div>
            <div>
              <p style={{ color: 'var(--text-secondary)' }}>Status / Provider</p>
              <p className="mt-1 font-medium">
                {detail.agreement.status} · {detail.agreement.provider}
              </p>
            </div>
            <div>
              <p style={{ color: 'var(--text-secondary)' }}>Signers</p>
              <p className="mt-1">
                Brand: {detail.agreement.brandSignedAt ? 'Signed' : 'Pending'} · Creator:{' '}
                {detail.agreement.creatorSignedAt ? 'Signed' : 'Pending'}
              </p>
            </div>
            <div>
              <p style={{ color: 'var(--text-secondary)' }}>PDF Artifacts</p>
              <p className="mt-1">
                Original: {detail.agreement.hasOriginalPdf ? 'Available' : 'Missing'} · Signed:{' '}
                {detail.agreement.hasSignedPdf ? 'Available' : 'Not finalized'}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Payments & Reconciliation */}
      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Payment Attempts &amp; Reconciliation</h2>
        {detail.paymentAttempts.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            No payment attempts recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="py-2 pr-4 font-medium">Attempt ID</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Funds Protection</th>
                  <th className="py-2 pr-4 font-medium">Amount</th>
                  <th className="py-2 pr-4 font-medium">Provider Refs</th>
                  <th className="py-2 font-medium">Receipt</th>
                </tr>
              </thead>
              <tbody>
                {detail.paymentAttempts.map((a) => (
                  <tr key={a.attemptId} className="border-b last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="py-2 pr-4 font-mono">
                      <Link
                        href={`/finance/payments/${encodeURIComponent(a.attemptId)}`}
                        className="text-violet-300 hover:underline"
                      >
                        {a.attemptId}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 font-medium">{a.status}</td>
                    <td className="py-2 pr-4">{a.fundsProtectionStatus ?? '—'}</td>
                    <td className="py-2 pr-4">{formatMoney(a.amountPaise, a.currency)}</td>
                    <td className="py-2 pr-4 font-mono text-[11px]">
                      {a.providerOrderId ?? '—'} / {a.providerPaymentId ?? '—'}
                    </td>
                    <td className="py-2">{a.receiptAvailable ? 'Available' : 'Unavailable'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {detail.reconciliation.length > 0 && (
          <div className="pt-2 border-t text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
            <p className="font-medium mb-1">Latest Reconciliation Items:</p>
            <ul className="space-y-1">
              {detail.reconciliation.map((r) => (
                <li key={r.id}>
                  <span className="font-mono">{r.id}</span> · {r.status}{' '}
                  {r.discrepancyReason ? `— ${r.discrepancyReason}` : ''} ({new Date(r.checkedAt).toLocaleString()})
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Deliverables */}
      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Deliverables &amp; Submissions</h2>
        {detail.deliverables.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            No deliverable submissions recorded yet.
          </p>
        ) : (
          <ul className="space-y-2 text-xs">
            {detail.deliverables.map((d) => (
              <li key={d.submissionId} className="flex justify-between border-b pb-2 last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>
                  <strong>{d.kind}</strong> v{d.version} · {d.status}
                  {d.notes ? ` — ${d.notes}` : ''}
                </span>
                <span style={{ color: 'var(--text-secondary)' }}>{new Date(d.submittedAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Recorded Chronological Timeline */}
      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Recorded Activity Timeline (Chronological)</h2>
        {detail.timeline.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            No recorded events found for this booking.
          </p>
        ) : (
          <ul className="space-y-2.5 text-xs">
            {detail.timeline.map((ev) => (
              <li key={ev.id} className="border-b pb-2 last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-medium">
                    <span className="mr-1.5 rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase">
                      {ev.source}
                    </span>
                    {ev.eventType}
                    {ev.fromStatus && ev.toStatus ? ` (${ev.fromStatus} → ${ev.toStatus})` : ''}
                  </span>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {ev.actorRole ?? 'SYSTEM'} · {new Date(ev.createdAt).toLocaleString()}
                  </span>
                </div>
                {ev.reason && (
                  <p className="mt-1" style={{ color: 'var(--text-secondary)' }}>
                    {ev.reason}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {disputeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleOpenDisputeSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">Open Dispute on Booking</h3>
            <div className="space-y-1">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Category
              </label>
              <select
                value={disputeCategory}
                onChange={(e) => setDisputeCategory(e.target.value)}
                className="w-full rounded-lg border p-2 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="DELIVERABLE_DISPUTE">Deliverable Quality / Non-Delivery</option>
                <option value="PAYMENT_DISPUTE">Payment / Hold / Refund Dispute</option>
                <option value="TIMELINE_BREACH">Timeline Breach</option>
                <option value="SCOPE_DISAGREEMENT">Scope Disagreement</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Summary Reason
              </label>
              <input
                required
                minLength={3}
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="Short summary of the dispute…"
                className="w-full rounded-lg border p-2 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Detailed Description
              </label>
              <textarea
                required
                minLength={5}
                rows={3}
                value={disputeDescription}
                onChange={(e) => setDisputeDescription(e.target.value)}
                placeholder="Context, evidence references, and requested resolution…"
                className="w-full rounded-lg border p-2 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
            {error && <p className="text-xs text-rose-500">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDisputeModalOpen(false)}
                className="rounded-lg border px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {busy ? 'Opening…' : 'Open Dispute'}
              </button>
            </div>
          </form>
        </div>
      )}

      {modalAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleActionSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">Booking Action: {modalAction}</h3>
            <textarea
              required
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="Enter investigation note or escalation reason (min 5 chars)…"
              className="w-full rounded-lg border p-2.5 text-sm outline-none"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            />
            {error && <p className="text-xs text-rose-400">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalAction(null)}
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
