'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

export interface BrandDetailRecord {
  overview: {
    userId: string;
    companyName: string;
    brandName: string | null;
    website: string | null;
    industry: string;
    accountType: string;
    accountStatus: string;
    companyEmailVerified: boolean;
    onboardingCompleted: boolean;
    verificationStatus: string;
    createdAt: string;
    updatedAt: string;
    nextAction: string | null;
    contactName: string;
    country: string;
    companySize: string | null;
    maskedContactEmail: string;
    maskedPan: string | null;
    maskedGstin: string | null;
    maskedCin: string | null;
  };
  bookings: Array<{
    bookingId: string;
    title: string;
    status: string;
    totalPayablePaise: string;
    createdAt: string;
  }>;
  financeSummary: {
    totalBookings: number;
    capturedCount: number;
    capturedTotalPaise: string;
    refundCount: number;
  };
  activity: Array<{
    id: string;
    action: string;
    actorStaffId?: string | null;
    reason?: string | null;
    createdAt: string;
  }>;
}

type TabKey = 'overview' | 'verification' | 'bookings' | 'finance' | 'activity';
type RevealField = 'pan' | 'gstin' | 'cin' | 'contactEmail';
type BrandActionType =
  | 'REQUEST_INFO'
  | 'ADD_NOTE'
  | 'APPROVE_VERIFICATION'
  | 'RESTRICT'
  | 'SUSPEND'
  | 'REINSTATE';

export function BrandDetailView({
  context,
  detail,
}: {
  context: AuthenticatedAdminContext;
  detail: BrandDetailRecord;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>('overview');
  const [revealed, setRevealed] = useState<Partial<Record<RevealField, string>>>({});
  const [revealModalField, setRevealModalField] = useState<RevealField | null>(null);
  const [revealReason, setRevealReason] = useState('');
  const [revealBusy, setRevealBusy] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);

  const [actionModalType, setActionModalType] = useState<BrandActionType | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const canReveal = context.permissions.includes('t3:reveal');
  const canWrite = context.permissions.includes('brands:write');

  const formatInr = (paiseStr: string) => {
    const n = Number(paiseStr || '0');
    return `₹${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  async function handleRevealSubmit(e: FormEvent) {
    e.preventDefault();
    if (!revealModalField) return;
    setRevealBusy(true);
    setRevealError(null);
    try {
      const res = await fetch('/api/ops/brands/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: detail.overview.userId,
          field: revealModalField,
          reason: revealReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'STEP_UP_REQUIRED') {
          throw new Error('Step-up passkey verification is required. Click "Step-Up" in the top bar first.');
        }
        throw new Error(data.error || 'Reveal failed.');
      }
      setRevealed((prev) => ({ ...prev, [revealModalField]: data.value ?? '(empty)' }));
      setRevealModalField(null);
      setRevealReason('');
    } catch (err) {
      setRevealError(err instanceof Error ? err.message : 'Reveal failed.');
    } finally {
      setRevealBusy(false);
    }
  }

  async function handleActionSubmit(e: FormEvent) {
    e.preventDefault();
    if (!actionModalType) return;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await fetch('/api/ops/brands/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: detail.overview.userId,
          action: actionModalType,
          reason: actionReason,
          expectedCurrentStatus: detail.overview.accountStatus,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'STEP_UP_REQUIRED') {
          throw new Error('Step-up passkey verification is required. Click "Step-Up" in the top bar first.');
        }
        throw new Error(data.error || 'Action failed.');
      }
      setActionModalType(null);
      setActionReason('');
      setActionMessage(`Action ${actionModalType} recorded.`);
      router.refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setActionBusy(false);
    }
  }

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'verification', label: 'Verification & Documents' },
    { key: 'bookings', label: `Campaigns & Bookings (${detail.bookings.length})` },
    { key: 'finance', label: 'Finance Summary' },
    { key: 'activity', label: `Activity (${detail.activity.length})` },
  ];

  return (
    <div className="space-y-6">
      {/* Summary Header Card */}
      <div
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-semibold text-violet-300">
              {detail.overview.accountStatus}
            </span>
            <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-xs">
              Verification: {detail.overview.verificationStatus}
            </span>
            <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
              {detail.overview.userId}
            </span>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {detail.overview.industry} · {detail.overview.country} · Contact: {detail.overview.contactName}
          </p>
        </div>

        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setActionModalType('APPROVE_VERIFICATION');
              }}
              className="rounded-lg bg-emerald-600/20 border border-emerald-500/40 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-600/30"
            >
              Approve Verification
            </button>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setActionModalType('REQUEST_INFO');
              }}
              className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Request Info
            </button>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setActionModalType('RESTRICT');
              }}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200"
            >
              Restrict
            </button>
            {detail.overview.accountStatus === 'SUSPENDED' ? (
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  setActionModalType('REINSTATE');
                }}
                className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200"
              >
                Reinstate
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  setActionModalType('SUSPEND');
                }}
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-200"
              >
                Suspend
              </button>
            )}
          </div>
        )}
      </div>

      {actionMessage && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {actionMessage}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === t.key ? 'bg-violet-600 text-white' : 'hover:bg-white/5'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 'overview' && (
        <div
          className="grid gap-4 rounded-2xl border p-5 sm:grid-cols-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Company Name</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.companyName}</p>
          </div>
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Brand Name</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.brandName ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Website</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.website ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Company Size & Type</p>
            <p className="mt-1 text-sm font-medium">
              {detail.overview.companySize ?? '—'} · {detail.overview.accountType}
            </p>
          </div>
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Onboarding Completed</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.onboardingCompleted ? 'Yes' : 'No'}</p>
          </div>
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Company Email Verified</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.companyEmailVerified ? 'Yes' : 'No'}</p>
          </div>
        </div>
      )}

      {tab === 'verification' && (
        <div
          className="space-y-4 rounded-2xl border p-5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            T3 sensitive fields are masked by default. Revealing a field requires Step-Up passkey verification and writes an immutable audit record.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                { key: 'contactEmail', label: 'Contact Email', masked: detail.overview.maskedContactEmail },
                { key: 'pan', label: 'PAN', masked: detail.overview.maskedPan },
                { key: 'gstin', label: 'GSTIN', masked: detail.overview.maskedGstin },
                { key: 'cin', label: 'CIN', masked: detail.overview.maskedCin },
              ] as Array<{ key: RevealField; label: string; masked: string | null }>
            ).map((f) => (
              <div
                key={f.key}
                className="flex items-center justify-between rounded-xl border p-3.5"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{f.label}</p>
                  <p className="mt-1 font-mono text-sm">
                    {revealed[f.key] ?? f.masked ?? 'Not provided'}
                  </p>
                </div>
                {canReveal && f.masked && !revealed[f.key] && (
                  <button
                    type="button"
                    onClick={() => {
                      setRevealError(null);
                      setRevealModalField(f.key);
                    }}
                    className="rounded-lg border border-violet-500/40 bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-200 hover:bg-violet-500/20"
                  >
                    Reveal
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'bookings' && (
        <div
          className="rounded-2xl border overflow-hidden"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {detail.bookings.length === 0 ? (
            <p className="p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              No bookings found for this brand.
            </p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Booking ID</th>
                  <th className="px-4 py-3 font-medium">Title</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Total Payable</th>
                  <th className="px-4 py-3 font-medium">Created</th>
                </tr>
              </thead>
              <tbody>
                {detail.bookings.map((b) => (
                  <tr key={b.bookingId} className="border-b last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-4 py-3 font-mono">
                      <Link
                        href={`/marketplace/bookings/${encodeURIComponent(b.bookingId)}`}
                        className="text-violet-300 hover:underline"
                      >
                        {b.bookingId}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{b.title}</td>
                    <td className="px-4 py-3">{b.status}</td>
                    <td className="px-4 py-3">{formatInr(b.totalPayablePaise)}</td>
                    <td className="px-4 py-3">{new Date(b.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'finance' && (
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="rounded-2xl border p-4" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Total Bookings</p>
            <p className="mt-2 text-2xl font-semibold">{detail.financeSummary.totalBookings}</p>
          </div>
          <div className="rounded-2xl border p-4" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Captured Payments</p>
            <p className="mt-2 text-2xl font-semibold">{detail.financeSummary.capturedCount}</p>
          </div>
          <div className="rounded-2xl border p-4" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Captured Total</p>
            <p className="mt-2 text-2xl font-semibold text-emerald-300">
              {formatInr(detail.financeSummary.capturedTotalPaise)}
            </p>
          </div>
          <div className="rounded-2xl border p-4" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Refunds</p>
            <p className="mt-2 text-2xl font-semibold">{detail.financeSummary.refundCount}</p>
          </div>
        </div>
      )}

      {tab === 'activity' && (
        <div
          className="rounded-2xl border p-5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {detail.activity.length === 0 ? (
            <p className="text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              No recorded audit activity for this brand.
            </p>
          ) : (
            <ul className="space-y-3 text-xs">
              {detail.activity.map((ev) => (
                <li key={ev.id} className="border-b pb-2 last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex justify-between font-medium">
                    <span>{ev.action}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>{new Date(ev.createdAt).toLocaleString()}</span>
                  </div>
                  {ev.reason && (
                    <p className="mt-1" style={{ color: 'var(--text-secondary)' }}>
                      Reason: {ev.reason}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Reveal Modal */}
      {revealModalField && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleRevealSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">Audited T3 Field Reveal ({revealModalField})</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Provide a case/verification reason (min 5 chars). This reveal is logged to staff_audit_logs.
            </p>
            <textarea
              required
              minLength={5}
              value={revealReason}
              onChange={(e) => setRevealReason(e.target.value)}
              placeholder="e.g., Verifying GSTIN certificate against KYC upload for ticket #104"
              className="w-full rounded-lg border p-3 text-sm outline-none"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              rows={3}
            />
            {revealError && <p className="text-xs text-rose-400">{revealError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevealModalField(null)}
                className="rounded-lg border px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={revealBusy}
                className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {revealBusy ? 'Revealing…' : 'Confirm Reveal'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Action Modal */}
      {actionModalType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleActionSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">Confirm Brand Action: {actionModalType}</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Enter an operational reason (min 5 chars). Protected by stale-state concurrency check ({detail.overview.accountStatus}).
            </p>
            <textarea
              required
              minLength={5}
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder="Explain the operational decision…"
              className="w-full rounded-lg border p-3 text-sm outline-none"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              rows={3}
            />
            {actionError && <p className="text-xs text-rose-400">{actionError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModalType(null)}
                className="rounded-lg border px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionBusy}
                className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {actionBusy ? 'Applying…' : 'Submit Action'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
