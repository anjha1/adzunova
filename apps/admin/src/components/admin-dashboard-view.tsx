'use client';

import Link from 'next/link';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

export interface DashboardData {
  counts: {
    pendingBrandReviews: number | null;
    pendingCreatorVerifications: number | null;
    pendingStaffInvitations: number | null;
    openApprovalRequests: number | null;
    openDisputes: number | null;
  };
  recentActivity: Array<{
    id: string;
    action: string;
    targetType: string;
    targetId: string;
    actorStaffId?: string | null;
    reason?: string | null;
    createdAt: string;
    href?: string;
  }>;
  dataSourceStatus: {
    identityDb: 'OK' | 'UNAVAILABLE';
    paymentsDb: 'OK' | 'UNAVAILABLE';
    adminDb: 'OK' | 'UNAVAILABLE';
  };
}

export function AdminDashboardView({
  context,
  data,
}: {
  context: AuthenticatedAdminContext;
  data: DashboardData;
}) {
  const canReadBrands = context.permissions.includes('brands:read');
  const canReadCreators = context.permissions.includes('creators:read');
  const canReadStaff = context.permissions.includes('staff:read');

  const cards = [
    {
      label: 'Pending Brand Reviews',
      value: data.counts.pendingBrandReviews,
      href: '/verification?entityType=BRAND',
      visible: canReadBrands,
      accent: 'text-amber-600 dark:text-amber-300',
    },
    {
      label: 'Pending Creator Verifications',
      value: data.counts.pendingCreatorVerifications,
      href: '/verification?entityType=CREATOR',
      visible: canReadCreators,
      accent: 'text-sky-600 dark:text-sky-300',
    },
    {
      label: 'Pending Staff Invitations',
      value: data.counts.pendingStaffInvitations,
      href: '/staff?tab=invitations',
      visible: canReadStaff,
      accent: 'text-violet-600 dark:text-violet-300',
    },
    {
      label: 'Open Dual-Approval Requests',
      value: data.counts.openApprovalRequests,
      href: '/staff?tab=approvals',
      visible: canReadStaff,
      accent: 'text-emerald-600 dark:text-emerald-300',
    },
    {
      label: 'Open Disputes',
      value: data.counts.openDisputes,
      href: '/trust/disputes',
      visible: context.permissions.includes('disputes:read'),
      accent: 'text-rose-600 dark:text-rose-300',
    },
  ].filter((c) => c.visible);

  const sources = [
    { key: 'identityDb', label: 'Identity DB (adzunova_identity)', status: data.dataSourceStatus.identityDb },
    { key: 'paymentsDb', label: 'Payments DB (adzunova_payments)', status: data.dataSourceStatus.paymentsDb },
    { key: 'adminDb', label: 'Admin DB (adzunova_admin)', status: data.dataSourceStatus.adminDb },
  ];

  return (
    <div className="space-y-6">
      {/* Operational Queues */}
      <section>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--text-secondary)' }}>
          Operational Queues
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {cards.map((card) => (
            <Link
              key={card.label}
              href={card.href}
              className="rounded-2xl border p-4 transition hover:border-violet-500/50"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {card.label}
              </p>
              <p className={`mt-2 text-2xl font-semibold ${card.accent}`}>
                {card.value === null ? '—' : card.value}
              </p>
            </Link>
          ))}
        </div>
      </section>

      {/* Quick Directory Links & Data Source Health */}
      <section className="grid gap-4 lg:grid-cols-3">
        <div
          className="rounded-2xl border p-5 lg:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Permitted Workspaces</h2>
            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              RBAC-scoped shortcuts
            </span>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {canReadBrands && (
              <Link
                href="/brands"
                className="rounded-xl border p-4 hover:border-violet-500/40"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <p className="text-sm font-semibold">Brands Directory</p>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Review onboarding, KYC, and bookings
                </p>
              </Link>
            )}
            {canReadCreators && (
              <Link
                href="/creators"
                className="rounded-xl border p-4 hover:border-violet-500/40"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <p className="text-sm font-semibold">Creators Directory</p>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Inspect social links, rates, and status
                </p>
              </Link>
            )}
            {canReadStaff && (
              <Link
                href="/staff"
                className="rounded-xl border p-4 hover:border-violet-500/40"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <p className="text-sm font-semibold">Portal Staff</p>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Invite staff, manage roles &amp; approvals
                </p>
              </Link>
            )}
          </div>
        </div>

        <div
          className="rounded-2xl border p-5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Data Source Health</h2>
          <ul className="mt-3 space-y-2">
            {sources.map((src) => (
              <li
                key={src.key}
                className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <span className="font-medium truncate pr-2">{src.label}</span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    src.status === 'OK'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {src.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Recent Permitted Activity */}
      <section
        className="rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Recent Operations Audit Activity</h2>
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Tamper-evident staff_audit_logs
          </span>
        </div>
        {data.recentActivity.length === 0 ? (
          <p className="py-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
            No recent permitted audit events recorded.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="py-2 pr-4 font-medium">Timestamp</th>
                  <th className="py-2 pr-4 font-medium">Action</th>
                  <th className="py-2 pr-4 font-medium">Target</th>
                  <th className="py-2 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody>
                {data.recentActivity.map((ev) => (
                  <tr key={ev.id} className="border-b last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="py-2.5 pr-4 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                      {new Date(ev.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 font-medium">{ev.action}</td>
                    <td className="py-2.5 pr-4 font-mono text-[11px]">
                      {ev.href ? (
                        <Link href={ev.href} className="text-violet-700 hover:underline dark:text-violet-300">
                          {ev.targetType}:{ev.targetId}
                        </Link>
                      ) : (
                        `${ev.targetType}:${ev.targetId}`
                      )}
                    </td>
                    <td className="py-2.5" style={{ color: 'var(--text-secondary)' }}>
                      {ev.reason ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
