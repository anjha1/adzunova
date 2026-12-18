'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

export interface VerificationCaseDetail {
  caseId: string;
  entityType: 'BRAND' | 'CREATOR';
  entityId: string;
  applicantName: string;
  subtitle: string;
  reviewState: 'PENDING' | 'IN_REVIEW' | 'AWAITING_EVIDENCE' | 'NEEDS_SECOND_REVIEW' | 'APPROVED' | 'REJECTED';
  riskLevel: 'STANDARD' | 'HIGH';
  requiresSecondReview: boolean;
  firstReviewerStaffId: string | null;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  submittedAt: string;
  updatedAt: string;
  version: number;
  entityHref: string;
  signals: Array<{
    key: string;
    label: string;
    status: 'PASS' | 'PENDING' | 'FAIL' | 'MISSING';
    detail: string;
  }>;
  evidenceChecklist: Array<{
    key: string;
    label: string;
    status: 'VERIFIED' | 'PENDING' | 'MISSING';
    detail: string;
    revealField?: 'pan' | 'gstin' | 'cin' | 'contactEmail';
  }>;
  maskedMetadata: {
    contactEmail: string;
    pan: string | null;
    gstin: string | null;
    cin: string | null;
  };
  history: Array<{
    id: string;
    action: string;
    actorStaffId: string | null;
    actorName: string | null;
    fromState: string | null;
    toState: string | null;
    reason: string | null;
    note: string | null;
    createdAt: string;
  }>;
}

type CaseActionType =
  | 'CLAIM'
  | 'ASSIGN'
  | 'REQUEST_EVIDENCE'
  | 'APPROVE'
  | 'REJECT'
  | 'ESCALATE'
  | 'ADD_NOTE';

export function VerificationCaseView({
  context,
  initialDetail,
  staffOptions,
}: {
  context: AuthenticatedAdminContext;
  initialDetail: VerificationCaseDetail;
  staffOptions: Array<{ id: string; displayName: string; primaryRole: string }>;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<VerificationCaseDetail>(initialDetail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [modalAction, setModalAction] = useState<CaseActionType | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [assignToStaffId, setAssignToStaffId] = useState(staffOptions[0]?.id ?? '');

  // Audited T3 reveal for brand fields
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealField, setRevealField] = useState<'pan' | 'gstin' | 'cin' | 'contactEmail' | null>(null);
  const [revealReason, setRevealReason] = useState('');
  const [revealError, setRevealError] = useState<string | null>(null);

  const canWrite =
    detail.entityType === 'BRAND'
      ? context.permissions.includes('brands:write')
      : context.permissions.includes('creators:write');
  const canAssign = ['SUPER_ADMIN', 'PLATFORM_ADMIN', 'VERIFICATION_LEAD'].includes(
    context.staff.primaryRole
  );
  const canReveal = detail.entityType === 'BRAND' && context.permissions.includes('t3:reveal');

  const isSecondReviewSameActor =
    detail.reviewState === 'NEEDS_SECOND_REVIEW' &&
    detail.firstReviewerStaffId === context.staff.id;

  async function submitAction(payload: {
    action: CaseActionType;
    reason?: string;
    note?: string;
    assignToStaffId?: string;
  }) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/ops/verification/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId: detail.caseId,
          expectedVersion: detail.version,
          ...payload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 409 && json.latest) {
          setDetail(json.latest);
        }
        throw new Error(json.error || 'Failed to apply case action.');
      }
      setDetail(json);
      setModalAction(null);
      setReason('');
      setNote('');
      setMessage(`Case updated: ${payload.action} (v${json.version}).`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleModalSubmit(e: FormEvent) {
    e.preventDefault();
    if (!modalAction) return;
    await submitAction({
      action: modalAction,
      reason: reason.trim() || undefined,
      note: note.trim() || undefined,
      assignToStaffId: modalAction === 'ASSIGN' ? assignToStaffId : undefined,
    });
  }

  async function handleRevealSubmit(e: FormEvent) {
    e.preventDefault();
    if (!revealField) return;
    setBusy(true);
    setRevealError(null);
    try {
      const res = await fetch('/api/ops/brands/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: detail.entityId,
          field: revealField,
          reason: revealReason,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.code === 'STEP_UP_REQUIRED') {
          throw new Error('Step-up passkey verification is required. Click "Step-Up" in the top bar first.');
        }
        throw new Error(json.error || 'Reveal failed.');
      }
      setRevealed((prev) => ({ ...prev, [revealField]: json.value ?? '(empty)' }));
      setRevealField(null);
      setRevealReason('');
    } catch (err) {
      setRevealError(err instanceof Error ? err.message : 'Reveal failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Case Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-semibold text-violet-300">
              {detail.reviewState}
            </span>
            <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-xs">
              {detail.entityType}
            </span>
            {detail.riskLevel === 'HIGH' && (
              <span className="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-semibold text-rose-300">
                HIGH RISK · 2ND REVIEW
              </span>
            )}
            <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
              v{detail.version}
            </span>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Owner: <strong>{detail.assignedToName ?? 'Unassigned'}</strong> · Submitted{' '}
            {new Date(detail.submittedAt).toLocaleString()} ·{' '}
            <Link href={detail.entityHref} className="text-violet-300 hover:underline">
              Open {detail.entityType === 'BRAND' ? 'Brand' : 'Creator'} Record →
            </Link>
          </p>
        </div>

        {canWrite && (
          <div className="flex flex-wrap gap-2">
            {detail.assignedToStaffId !== context.staff.id && (
              <button
                type="button"
                disabled={busy}
                onClick={() => submitAction({ action: 'CLAIM' })}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Claim Case
              </button>
            )}
            {canAssign && staffOptions.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setModalAction('ASSIGN');
                }}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Assign
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setError(null);
                setModalAction('ADD_NOTE');
              }}
              className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Add Note
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setModalAction('REQUEST_EVIDENCE');
              }}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200"
            >
              Request Evidence
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setModalAction('ESCALATE');
              }}
              className="rounded-lg border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-200"
            >
              Escalate
            </button>
            <button
              type="button"
              disabled={busy || isSecondReviewSameActor}
              title={
                isSecondReviewSameActor
                  ? 'Second review must be completed by a different reviewer'
                  : 'Approve verification'
              }
              onClick={() => {
                if (detail.reviewState === 'NEEDS_SECOND_REVIEW') {
                  setError(null);
                  setModalAction('APPROVE');
                } else {
                  void submitAction({ action: 'APPROVE', reason: 'All verification signals reviewed.' });
                }
              }}
              className="rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-1.5 text-xs font-medium text-emerald-200 disabled:opacity-40"
            >
              {detail.reviewState === 'NEEDS_SECOND_REVIEW' ? '2nd-Review Approve' : 'Approve'}
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setModalAction('REJECT');
              }}
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-200"
            >
              Reject
            </button>
          </div>
        )}
      </div>

      {isSecondReviewSameActor && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          Second-review policy: You completed or escalated the initial review. Another authorized reviewer must sign off to approve this case.
        </div>
      )}

      {message && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Verification Signals */}
      <section
        className="rounded-2xl border p-5 space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Verification Signals</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {detail.signals.map((sig) => (
            <div
              key={sig.key}
              className="rounded-xl border p-3.5"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">{sig.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    sig.status === 'PASS'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : sig.status === 'PENDING'
                      ? 'bg-amber-500/15 text-amber-300'
                      : sig.status === 'FAIL'
                      ? 'bg-rose-500/15 text-rose-300'
                      : 'bg-white/10 text-gray-300'
                  }`}
                >
                  {sig.status}
                </span>
              </div>
              <p className="mt-1.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                {sig.detail}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Evidence Checklist & Masked T3 Reveal */}
      <section
        className="rounded-2xl border p-5 space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Evidence Checklist</h2>
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Sensitive fields masked by default (Step-Up required to reveal)
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {detail.evidenceChecklist.map((ev) => (
            <div
              key={ev.key}
              className="flex items-center justify-between rounded-xl border p-3.5"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="min-w-0 pr-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold">{ev.label}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      ev.status === 'VERIFIED'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : ev.status === 'PENDING'
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-white/10 text-gray-300'
                    }`}
                  >
                    {ev.status}
                  </span>
                </div>
                <p className="mt-1 font-mono text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                  {ev.revealField && revealed[ev.revealField] ? revealed[ev.revealField] : ev.detail}
                </p>
              </div>
              {canReveal && ev.revealField && !revealed[ev.revealField] && (
                <button
                  type="button"
                  onClick={() => {
                    setRevealError(null);
                    setRevealField(ev.revealField!);
                  }}
                  className="shrink-0 rounded-lg border border-violet-500/40 bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-200 hover:bg-violet-500/20"
                >
                  Reveal
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Decision History & Internal Notes */}
      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Decision History &amp; Internal Notes</h2>
        {detail.history.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            No reviewer transitions or notes recorded yet.
          </p>
        ) : (
          <ul className="space-y-3 text-xs">
            {detail.history.map((h) => (
              <li key={h.id} className="border-b pb-2.5 last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {h.action}
                    {h.fromState && h.toState && h.fromState !== h.toState
                      ? ` (${h.fromState} → ${h.toState})`
                      : ''}
                  </span>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {h.actorName ?? h.actorStaffId ?? 'System'} · {new Date(h.createdAt).toLocaleString()}
                  </span>
                </div>
                {h.reason && (
                  <p className="mt-1" style={{ color: 'var(--text-secondary)' }}>
                    Reason: {h.reason}
                  </p>
                )}
                {h.note && (
                  <p className="mt-1 rounded bg-white/5 px-2.5 py-1.5">
                    Note: {h.note}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Action Modal */}
      {modalAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleModalSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">Case Action: {modalAction}</h3>
            {modalAction === 'ASSIGN' && (
              <div>
                <label className="block text-xs mb-1">Assign to Reviewer</label>
                <select
                  value={assignToStaffId}
                  onChange={(e) => setAssignToStaffId(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  {staffOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName} ({s.primaryRole})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(modalAction === 'REQUEST_EVIDENCE' ||
              modalAction === 'REJECT' ||
              modalAction === 'ESCALATE' ||
              modalAction === 'APPROVE') && (
              <div>
                <label className="block text-xs mb-1">
                  Reason {modalAction !== 'APPROVE' ? '(required, min 5 chars)' : '(optional)'}
                </label>
                <textarea
                  required={modalAction !== 'APPROVE'}
                  minLength={modalAction !== 'APPROVE' ? 5 : undefined}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  placeholder="Enter verification decision rationale…"
                  className="w-full rounded-lg border p-2.5 text-sm outline-none"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
            )}

            {modalAction === 'ADD_NOTE' && (
              <div>
                <label className="block text-xs mb-1">Internal Note (min 3 chars)</label>
                <textarea
                  required
                  minLength={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={3}
                  placeholder="Internal reviewer observation…"
                  className="w-full rounded-lg border p-2.5 text-sm outline-none"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
            )}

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
                {busy ? 'Submitting…' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* T3 Reveal Modal */}
      {revealField && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleRevealSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">Audited T3 Reveal ({revealField})</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Enter your verification reason (min 5 chars). Logged to staff_audit_logs.
            </p>
            <textarea
              required
              minLength={5}
              value={revealReason}
              onChange={(e) => setRevealReason(e.target.value)}
              rows={3}
              placeholder="e.g., Validating PAN/GSTIN against corporate domain"
              className="w-full rounded-lg border p-2.5 text-sm outline-none"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            />
            {revealError && <p className="text-xs text-rose-400">{revealError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevealField(null)}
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
                {busy ? 'Revealing…' : 'Confirm Reveal'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
