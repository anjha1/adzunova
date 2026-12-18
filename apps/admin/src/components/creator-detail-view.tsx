'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

export interface CreatorDetailRecord {
  overview: {
    userId: string;
    displayName: string;
    handle: string | null;
    category: string;
    country: string;
    accountStatus: string;
    profileStatus: string;
    storefrontVisibility: string | null;
    connectedPlatforms: string[];
    lastSyncAt: string | null;
    activeBookingsCount: number;
    createdAt: string;
    maskedEmail: string;
    bio: string | null;
    location: string | null;
    kycStatus: string | null;
  };
  socialAccounts: Array<{
    platform: string;
    handle: string | null;
    connectionStatus: string;
    followersCount: number | null;
    engagementRate: number | null;
    lastSyncedAt: string | null;
  }>;
  storefront: {
    slug: string | null;
    headline: string | null;
    packagesCount: number;
    packages: Array<{
      id: string;
      title: string;
      pricePaise: string;
      status: string;
    }>;
  };
  bookings: Array<{
    bookingId: string;
    title: string;
    status: string;
    creatorNetPaise: string;
    createdAt: string;
  }>;
  activity: Array<{
    id: string;
    action: string;
    actorStaffId?: string | null;
    reason?: string | null;
    createdAt: string;
  }>;
}

type TabKey = 'overview' | 'social' | 'storefront' | 'bookings' | 'verification' | 'activity';
type CreatorActionType =
  | 'APPROVE_PROFILE'
  | 'REQUEST_CHANGES'
  | 'HIDE_STOREFRONT'
  | 'SHOW_STOREFRONT'
  | 'RESTRICT'
  | 'SUSPEND'
  | 'REINSTATE'
  | 'ADD_NOTE';

export function CreatorDetailView({
  context,
  detail,
}: {
  context: AuthenticatedAdminContext;
  detail: CreatorDetailRecord;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>('overview');
  const [actionModalType, setActionModalType] = useState<CreatorActionType | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const canWrite = context.permissions.includes('creators:write');

  const formatInr = (paiseStr: string) => {
    const n = Number(paiseStr || '0');
    return `₹${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  async function handleActionSubmit(e: FormEvent) {
    e.preventDefault();
    if (!actionModalType) return;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await fetch('/api/ops/creators/action', {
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
      setActionMessage(`Action ${actionModalType} applied.`);
      router.refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setActionBusy(false);
    }
  }

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'social', label: `Social Accounts (${detail.socialAccounts.length})` },
    { key: 'storefront', label: `Storefront & Rates (${detail.storefront.packagesCount})` },
    { key: 'bookings', label: `Bookings (${detail.bookings.length})` },
    { key: 'verification', label: 'Verification & Moderation' },
    { key: 'activity', label: `Activity (${detail.activity.length})` },
  ];

  const isDisruptiveAction =
    actionModalType === 'SUSPEND' ||
    actionModalType === 'RESTRICT' ||
    actionModalType === 'HIDE_STOREFRONT';

  return (
    <div className="space-y-6">
      {/* Header Summary Card */}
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
              Profile: {detail.overview.profileStatus}
            </span>
            {detail.overview.activeBookingsCount > 0 && (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                {detail.overview.activeBookingsCount} Active Bookings
              </span>
            )}
          </div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {detail.overview.category} · {detail.overview.country} · Email: {detail.overview.maskedEmail}
          </p>
        </div>

        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setActionModalType('APPROVE_PROFILE');
              }}
              className="rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-1.5 text-xs font-medium text-emerald-200"
            >
              Approve Profile
            </button>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setActionModalType('REQUEST_CHANGES');
              }}
              className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Request Changes
            </button>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setActionModalType(
                  detail.overview.storefrontVisibility === 'HIDDEN' ? 'SHOW_STOREFRONT' : 'HIDE_STOREFRONT'
                );
              }}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200"
            >
              {detail.overview.storefrontVisibility === 'HIDDEN' ? 'Show Storefront' : 'Hide Storefront'}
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

      {tab === 'overview' && (
        <div
          className="grid gap-4 rounded-2xl border p-5 sm:grid-cols-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Handle</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.handle ? `@${detail.overview.handle}` : '—'}</p>
          </div>
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Location</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.location ?? detail.overview.country}</p>
          </div>
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Storefront Visibility</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.storefrontVisibility ?? 'PUBLIC'}</p>
          </div>
          <div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Creator KYC Status</p>
            <p className="mt-1 text-sm font-medium">{detail.overview.kycStatus ?? 'NOT_STARTED'}</p>
          </div>
          <div className="sm:col-span-2">
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Bio</p>
            <p className="mt-1 text-sm">{detail.overview.bio ?? '—'}</p>
          </div>
        </div>
      )}

      {tab === 'social' && (
        <div
          className="rounded-2xl border p-5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {detail.socialAccounts.length === 0 ? (
            <p className="text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              No social accounts connected.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {detail.socialAccounts.map((sa, idx) => (
                <div
                  key={`${sa.platform}-${idx}`}
                  className="rounded-xl border p-4"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{sa.platform}</span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      {sa.connectionStatus}
                    </span>
                  </div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {sa.handle ? `@${sa.handle}` : 'Handle unavailable'}
                  </p>
                  <div className="mt-3 flex gap-4 text-xs">
                    <span>Followers: {sa.followersCount?.toLocaleString() ?? '—'}</span>
                    <span>ER: {sa.engagementRate !== null ? `${sa.engagementRate}%` : '—'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'storefront' && (
        <div
          className="space-y-4 rounded-2xl border p-5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap gap-6 text-xs">
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Slug: </span>
              <span className="font-mono">{detail.storefront.slug ?? '—'}</span>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Headline: </span>
              <span>{detail.storefront.headline ?? '—'}</span>
            </div>
          </div>
          {detail.storefront.packages.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              No rate packages configured.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {detail.storefront.packages.map((pkg) => (
                <div
                  key={pkg.id}
                  className="rounded-xl border p-3.5"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">{pkg.title}</span>
                    <span className="text-xs font-semibold text-emerald-300">{formatInr(pkg.pricePaise)}</span>
                  </div>
                  <p className="mt-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    Status: {pkg.status}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'bookings' && (
        <div
          className="rounded-2xl border overflow-hidden"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {detail.bookings.length === 0 ? (
            <p className="p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              No bookings found for this creator.
            </p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Booking ID</th>
                  <th className="px-4 py-3 font-medium">Title</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Creator Net</th>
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
                    <td className="px-4 py-3">{formatInr(b.creatorNetPaise)}</td>
                    <td className="px-4 py-3">{new Date(b.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'verification' && (
        <div
          className="space-y-3 rounded-2xl border p-5 text-xs"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p>
            <span style={{ color: 'var(--text-secondary)' }}>Account Status: </span>
            <span className="font-semibold">{detail.overview.accountStatus}</span>
          </p>
          <p>
            <span style={{ color: 'var(--text-secondary)' }}>Profile Status: </span>
            <span className="font-semibold">{detail.overview.profileStatus}</span>
          </p>
          <p>
            <span style={{ color: 'var(--text-secondary)' }}>Creator KYC Status: </span>
            <span className="font-semibold">{detail.overview.kycStatus ?? 'NOT_STARTED'}</span>
          </p>
        </div>
      )}

      {tab === 'activity' && (
        <div
          className="rounded-2xl border p-5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {detail.activity.length === 0 ? (
            <p className="text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              No recorded audit activity for this creator.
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

      {/* Action Modal with Active Bookings Impact Warning */}
      {actionModalType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <form
            onSubmit={handleActionSubmit}
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold">Confirm Creator Action: {actionModalType}</h3>

            {isDisruptiveAction && detail.overview.activeBookingsCount > 0 && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                Warning: This creator currently has{' '}
                <strong>{detail.overview.activeBookingsCount} active booking(s)</strong>. Suspending or hiding may affect in-flight brand deliverables.
              </div>
            )}

            <textarea
              required
              minLength={5}
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder="Enter operational reason (min 5 chars)…"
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
