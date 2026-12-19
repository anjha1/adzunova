'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';
import type { BookingDetailRecord } from '@/components/booking-detail-view';

export interface DisputeDetailRecord {
  disputeId: string;
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  category: string;
  reason: string;
  description: string;
  status: string;
  version: number;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  proposedOutcome: 'RESOLVED_RELEASE' | 'RESOLVED_REFUND' | 'RESOLVED_PARTIAL_REFUND' | 'DISMISSED' | null;
  proposedAmountPaise: string | null;
  proposedReason: string | null;
  proposedByStaffId: string | null;
  proposedByName: string | null;
  approvedByStaffId: string | null;
  approvedByName: string | null;
  financeApprovalRequestId: string | null;
  financeHandoffState:
    | 'NOT_REQUIRED'
    | 'DECISION_PENDING'
    | 'FINANCE_REQUEST_PENDING'
    | 'EXECUTION_BLOCKED'
    | 'PROVIDER_OUTCOME_VERIFIED';
  evidenceAssets: Array<{ assetId: string; label: string; accessMode: 'PRIVATE_SCOPED' }>;
  internalNotes: Array<{
    id: string;
    actorStaffId: string;
    actorName: string;
    note: string;
    createdAt: string;
  }>;
  participantMessages: Array<{
    id: string;
    senderRole: 'BRAND' | 'CREATOR' | 'STAFF';
    body: string;
    createdAt: string;
  }>;
  history: Array<{
    id: string;
    action: string;
    actorStaffId: string | null;
    actorName: string | null;
    fromStatus: string | null;
    toStatus: string | null;
    reason: string | null;
    createdAt: string;
  }>;
  bookingSummary: BookingDetailRecord | null;
  createdAt: string;
  updatedAt: string;
}

function formatPaise(paise: string | null | undefined): string {
  if (!paise) return '—';
  const n = Number(paise);
  if (!Number.isFinite(n)) return 'Unavailable';
  return `₹${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function DisputeDetailView({
  context,
  dispute: initialDispute,
}: {
  context: AuthenticatedAdminContext;
  dispute: DisputeDetailRecord;
}) {
  const router = useRouter();
  const [dispute, setDispute] = useState(initialDispute);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [noteText, setNoteText] = useState('');
  const [proposedOutcome, setProposedOutcome] = useState<
    'RESOLVED_RELEASE' | 'RESOLVED_REFUND' | 'RESOLVED_PARTIAL_REFUND' | 'DISMISSED'
  >('RESOLVED_REFUND');
  const [proposedAmountRupees, setProposedAmountRupees] = useState('');
  const [decisionReason, setDecisionReason] = useState('');
  const [approvalReason, setApprovalReason] = useState('');

  const canPropose = context.permissions.includes('disputes:propose');
  const canApprove = context.permissions.includes('disputes:approve');
  const isProposerSelf = dispute.proposedByStaffId === context.staff.id;
  const isClosed = dispute.status.startsWith('RESOLVED_') || dispute.status === 'DISMISSED';

  async function runAction(payload: Record<string, unknown>, successMsg: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/ops/disputes/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          disputeId: dispute.disputeId,
          expectedVersion: dispute.version,
          ...payload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.latest) setDispute(json.latest);
        if (json.errorCode === 'step_up_required') {
          throw new Error('Passkey Step-Up required. Click Step-Up in the top bar and retry.');
        }
        throw new Error(json.error || 'Action failed.');
      }
      setDispute(json);
      setMessage(successMsg);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update dispute.');
    } finally {
      setBusy(false);
    }
  }

  function submitNote(e: FormEvent) {
    e.preventDefault();
    runAction({ action: 'ADD_NOTE', note: noteText }, 'Internal staff note recorded.').then(() =>
      setNoteText('')
    );
  }

  function submitProposal(e: FormEvent) {
    e.preventDefault();
    const paise =
      proposedOutcome === 'DISMISSED'
        ? undefined
        : String(Math.round(Number(proposedAmountRupees || '0') * 100));
    runAction(
      {
        action: 'PROPOSE_DECISION',
        proposedOutcome,
        proposedAmountPaise: paise,
        reason: decisionReason,
      },
      'Decision proposed for independent Lead approval.'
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
              <h1 className="text-lg font-semibold">{dispute.disputeId}</h1>
              <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
                {dispute.status}
              </span>
              <span className="rounded-full border px-2.5 py-0.5 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                v{dispute.version}
              </span>
              <span className="rounded-full border px-2.5 py-0.5 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                Handoff: {dispute.financeHandoffState}
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Booking:{' '}
              <Link
                href={`/marketplace/bookings/${encodeURIComponent(dispute.bookingId)}`}
                className="text-violet-700 hover:underline dark:text-violet-300"
              >
                {dispute.bookingId}
              </Link>{' '}
              · Brand: {dispute.brandName} · Creator: {dispute.creatorName} · Owner:{' '}
              {dispute.assignedToName ?? 'Unassigned'}
            </p>
          </div>

          {canPropose && !isClosed && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction({ action: 'CLAIM' }, 'Case claimed.')}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Claim Case
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    { action: 'REQUEST_EVIDENCE', reason: 'Additional participant evidence requested.' },
                    'Evidence request logged.'
                  )
                }
                className="rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Request Evidence
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    { action: 'ESCALATE', reason: 'Escalated to Dispute Lead.' },
                    'Case escalated.'
                  )
                }
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300"
              >
                Escalate
              </button>
            </div>
          )}
        </div>

        <div className="rounded-xl border p-3 text-xs space-y-1" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}>
          <div>
            <strong>Category:</strong> {dispute.category} · <strong>Reason:</strong> {dispute.reason}
          </div>
          <p style={{ color: 'var(--text-secondary)' }}>{dispute.description || 'No description recorded.'}</p>
        </div>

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

      {/* Linked Booking Context + Evidence */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section
          className="rounded-2xl border p-5 space-y-2 text-xs"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Linked Booking &amp; Funds Context</h2>
          {dispute.bookingSummary ? (
            <>
              <div>Status: {dispute.bookingSummary.overview.status}</div>
              <div>Brand Total Payable: {formatPaise(dispute.bookingSummary.quote.brandTotalPayablePaise)}</div>
              <div>Creator Net Earnings: {formatPaise(dispute.bookingSummary.quote.creatorNetPaise)}</div>
              <div>
                Agreement:{' '}
                {dispute.bookingSummary.agreement
                  ? `${dispute.bookingSummary.agreement.agreementId} v${dispute.bookingSummary.agreement.version} (${dispute.bookingSummary.agreement.status})`
                  : 'No active agreement'}
              </div>
              <div>Blocker: {dispute.bookingSummary.blocker.headline}</div>
            </>
          ) : (
            <p style={{ color: 'var(--text-secondary)' }}>Booking summary unavailable.</p>
          )}
        </section>

        <section
          className="rounded-2xl border p-5 space-y-2 text-xs"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Private Evidence Assets (Case-Scoped)</h2>
          {dispute.evidenceAssets.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)' }}>No evidence assets attached.</p>
          ) : (
            <ul className="space-y-1.5">
              {dispute.evidenceAssets.map((a) => (
                <li key={a.assetId} className="flex items-center justify-between rounded-lg border px-3 py-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <span>{a.label}</span>
                  <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{a.accessMode}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Decision Proposal & Maker-Checker Approval */}
      <section
        className="rounded-2xl border p-5 space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Decision &amp; Finance Approvals Handoff</h2>

        {dispute.proposedOutcome && (
          <div className="rounded-xl border p-3 text-xs space-y-1" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}>
            <div>
              <strong>Proposed Outcome:</strong> {dispute.proposedOutcome} ·{' '}
              <strong>Amount:</strong> {formatPaise(dispute.proposedAmountPaise)}
            </div>
            <div>
              <strong>Proposed by:</strong> {dispute.proposedByName ?? dispute.proposedByStaffId}
            </div>
            <div style={{ color: 'var(--text-secondary)' }}>{dispute.proposedReason}</div>
            {dispute.financeApprovalRequestId && (
              <div className="pt-1">
                Finance Approval Request:{' '}
                <Link href="/finance/approvals" className="font-semibold text-emerald-700 hover:underline dark:text-emerald-300">
                  {dispute.financeApprovalRequestId}
                </Link>
              </div>
            )}
          </div>
        )}

        {canPropose && !isClosed && !dispute.proposedOutcome && (
          <form onSubmit={submitProposal} className="grid gap-3 md:grid-cols-4">
            <select
              value={proposedOutcome}
              onChange={(e) => setProposedOutcome(e.target.value as typeof proposedOutcome)}
              className="rounded-lg border px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <option value="RESOLVED_REFUND">Full Refund to Brand</option>
              <option value="RESOLVED_PARTIAL_REFUND">Partial Refund</option>
              <option value="RESOLVED_RELEASE">Release to Creator</option>
              <option value="DISMISSED">Dismiss Dispute</option>
            </select>
            <input
              type="number"
              step="0.01"
              min="0"
              disabled={proposedOutcome === 'DISMISSED'}
              value={proposedAmountRupees}
              onChange={(e) => setProposedAmountRupees(e.target.value)}
              placeholder="Amount (INR)"
              className="rounded-lg border px-3 py-2 text-xs outline-none disabled:opacity-40"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            />
            <input
              required
              minLength={5}
              value={decisionReason}
              onChange={(e) => setDecisionReason(e.target.value)}
              placeholder="Written decision rationale…"
              className="rounded-lg border px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
            >
              Propose Decision
            </button>
          </form>
        )}

        {dispute.proposedOutcome && !isClosed && canApprove && (
          <div className="space-y-2">
            {isProposerSelf ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Maker-checker enforcement: you proposed this decision. An independent Dispute Lead must approve or reject it.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <input
                  value={approvalReason}
                  onChange={(e) => setApprovalReason(e.target.value)}
                  placeholder="Approval / rejection reason (min 5 chars)…"
                  className="min-w-[260px] flex-1 rounded-lg border px-3 py-2 text-xs outline-none"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                />
                <button
                  type="button"
                  disabled={busy || approvalReason.trim().length < 5}
                  onClick={() =>
                    runAction(
                      { action: 'APPROVE_DECISION', reason: approvalReason },
                      'Decision approved and handed off to Finance Approvals (if financial).'
                    )
                  }
                  className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
                >
                  Approve Decision
                </button>
                <button
                  type="button"
                  disabled={busy || approvalReason.trim().length < 5}
                  onClick={() =>
                    runAction(
                      { action: 'REJECT_PROPOSAL', reason: approvalReason },
                      'Proposal rejected; returned to UNDER_REVIEW.'
                    )
                  }
                  className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
                >
                  Reject Proposal
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Internal Staff Notes vs Participant Messages */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section
          className="rounded-2xl border p-5 space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Internal Staff Notes (Never Visible to Participants)</h2>
          <ul className="space-y-2 text-xs">
            {dispute.internalNotes.length === 0 ? (
              <li style={{ color: 'var(--text-secondary)' }}>No internal notes yet.</li>
            ) : (
              dispute.internalNotes.map((n) => (
                <li key={n.id} className="rounded-lg border p-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="font-medium">
                    {n.actorName} · <span style={{ color: 'var(--text-secondary)' }}>{new Date(n.createdAt).toLocaleString()}</span>
                  </div>
                  <p className="mt-1">{n.note}</p>
                </li>
              ))
            )}
          </ul>
          {canPropose && (
            <form onSubmit={submitNote} className="flex gap-2">
              <input
                required
                minLength={3}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Add internal staff note…"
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
          <h2 className="text-sm font-semibold">Case History</h2>
          <ul className="space-y-2 text-xs">
            {dispute.history.map((h) => (
              <li key={h.id} className="border-b pb-2 last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex justify-between">
                  <span className="font-medium">
                    {h.action} {h.fromStatus && h.toStatus ? `(${h.fromStatus} → ${h.toStatus})` : ''}
                  </span>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {h.actorName ?? 'SYSTEM'} · {new Date(h.createdAt).toLocaleString()}
                  </span>
                </div>
                {h.reason && <p style={{ color: 'var(--text-secondary)' }}>{h.reason}</p>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
