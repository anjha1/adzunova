'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';
import { STAFF_ROLE_CATALOG, StaffInviteWizard } from '@/components/staff-invite-wizard';

export interface StaffDirectoryData {
  staff: Array<{
    id: string;
    maskedEmail: string;
    displayName: string;
    primaryRole: string;
    status: string;
    passkeyCount: number;
    lastLoginAt: string | null;
    createdAt: string;
  }>;
  invitations: Array<{
    id: string;
    maskedEmail: string;
    role: string;
    status: 'AWAITING_APPROVAL' | 'SENT' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
    invitedBy: string | null;
    approvedBy: string | null;
    expiresAt: string;
    usedAt: string | null;
    createdAt: string;
  }>;
}

type StaffTab = 'directory' | 'invitations' | 'roles' | 'reviews';

export function StaffDirectoryView({
  context,
  data,
  initialTab,
}: {
  context: AuthenticatedAdminContext;
  data: StaffDirectoryData;
  initialTab: StaffTab;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<StaffTab>(initialTab);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canInvite = context.permissions.includes('staff:invite');
  const canApprove = context.permissions.includes('staff:approve');
  const canManage = context.permissions.includes('staff:manage');

  async function handleInvitationAction(
    invitationId: string,
    action: 'approve' | 'resend' | 'revoke'
  ) {
    setBusyId(invitationId);
    setFeedback(null);
    setError(null);
    try {
      const res = await fetch(`/api/ops/staff/invitations/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invitationId }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.code === 'STEP_UP_REQUIRED') {
          throw new Error('Step-up passkey verification is required. Click "Step-Up" in the top bar first.');
        }
        throw new Error(json.error || `Failed to ${action} invitation.`);
      }
      setFeedback(
        json.inviteUrl
          ? `Invitation ${action}d. One-time URL: ${json.inviteUrl}`
          : `Invitation ${action}d successfully.`
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invitation action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { key: 'directory' as const, label: `Staff Directory (${data.staff.length})` },
            { key: 'invitations' as const, label: `Invitations & Approvals (${data.invitations.length})` },
            { key: 'roles' as const, label: 'Role Catalog' },
            { key: 'reviews' as const, label: 'Access Reviews' },
          ].map((t) => (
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

        {canInvite && (
          <button
            type="button"
            onClick={() => setWizardOpen(true)}
            className="rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-violet-500"
          >
            + Invite Portal Staff
          </button>
        )}
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 break-all">
          {feedback}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {tab === 'directory' && (
        <div
          className="rounded-2xl border overflow-hidden"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Staff Member</th>
                  <th className="px-4 py-3 font-medium">Primary Role</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Passkeys</th>
                  <th className="px-4 py-3 font-medium">Last Login</th>
                  <th className="px-4 py-3 font-medium text-right">Manage</th>
                </tr>
              </thead>
              <tbody>
                {data.staff.map((s) => (
                  <tr key={s.id} className="border-b last:border-0 hover:bg-white/5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-4 py-3">
                      <Link href={`/staff/${s.id}`} className="font-semibold text-violet-300 hover:underline">
                        {s.displayName}
                      </Link>
                      <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {s.maskedEmail}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">{s.primaryRole}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          s.status === 'ACTIVE'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">{s.passkeyCount}</td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {s.lastLoginAt ? new Date(s.lastLoginAt).toLocaleDateString() : 'Never'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/staff/${s.id}`}
                        className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:bg-white/10"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'invitations' && (
        <div
          className="rounded-2xl border overflow-hidden"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {data.invitations.length === 0 ? (
            <p className="p-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              No staff invitations found.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                    <th className="px-4 py-3 font-medium">Invitee</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Expires</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.invitations.map((inv) => {
                    const isSelfInvite = inv.invitedBy === context.staff.id;
                    return (
                      <tr key={inv.id} className="border-b last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                        <td className="px-4 py-3 font-medium">{inv.maskedEmail}</td>
                        <td className="px-4 py-3">{inv.role}</td>
                        <td className="px-4 py-3">
                          <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] font-semibold">
                            {inv.status}
                          </span>
                        </td>
                        <td className="px-4 py-3" style={{ color: 'var(--text-secondary)' }}>
                          {new Date(inv.expiresAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right space-x-1.5">
                          {inv.status === 'AWAITING_APPROVAL' && canApprove && (
                            <button
                              type="button"
                              disabled={busyId === inv.id || isSelfInvite}
                              title={isSelfInvite ? 'You cannot approve your own invitation (dual-control)' : 'Approve invitation'}
                              onClick={() => handleInvitationAction(inv.id, 'approve')}
                              className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200 disabled:opacity-40"
                            >
                              Approve
                            </button>
                          )}
                          {(inv.status === 'SENT' || inv.status === 'AWAITING_APPROVAL') && canInvite && (
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => handleInvitationAction(inv.id, 'resend')}
                              className="rounded border px-2 py-1 text-[11px] hover:bg-white/5 disabled:opacity-40"
                              style={{ borderColor: 'var(--border-subtle)' }}
                            >
                              Resend
                            </button>
                          )}
                          {(inv.status === 'SENT' || inv.status === 'AWAITING_APPROVAL') && canManage && (
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => handleInvitationAction(inv.id, 'revoke')}
                              className="rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200 disabled:opacity-40"
                            >
                              Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'roles' && (
        <div className="grid gap-4 sm:grid-cols-2">
          {STAFF_ROLE_CATALOG.map((r) => (
            <div
              key={r.role}
              className="rounded-2xl border p-4 space-y-2"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{r.label}</h3>
                <span className="font-mono text-[10px] text-violet-300">{r.role}</span>
              </div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {r.description}
              </p>
              <div className="flex flex-wrap gap-1 pt-1">
                {r.permissions.map((p) => (
                  <span key={p} className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px]">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'reviews' && (
        <div
          className="rounded-2xl border p-5 space-y-3 text-xs"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h3 className="text-sm font-semibold">Quarterly Access Recertification</h3>
          <p style={{ color: 'var(--text-secondary)' }}>
            Active staff accounts: {data.staff.filter((s) => s.status === 'ACTIVE').length} · Pending invitations:{' '}
            {data.invitations.filter((i) => i.status === 'AWAITING_APPROVAL' || i.status === 'SENT').length}.
          </p>
          <p style={{ color: 'var(--text-secondary)' }}>
            Review each staff member&apos;s role, passkey count, and last login in the Staff Directory and use offboarding controls if access is no longer needed.
          </p>
        </div>
      )}

      {wizardOpen && (
        <StaffInviteWizard context={context} onClose={() => setWizardOpen(false)} />
      )}
    </div>
  );
}
