'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';
import { STAFF_ROLE_CATALOG } from '@/components/staff-invite-wizard';

export interface StaffDetailData {
  staff: {
    id: string;
    maskedEmail: string;
    displayName: string;
    primaryRole: string;
    status: string;
    passkeyCount: number;
    lastLoginAt: string | null;
    createdAt: string;
  };
  auditEvents: Array<{
    id: string;
    eventType: string;
    outcome: string;
    createdAt: string;
  }>;
}

export function StaffDetailView({
  context,
  detail,
}: {
  context: AuthenticatedAdminContext;
  detail: StaffDetailData;
}) {
  const router = useRouter();
  const [newRole, setNewRole] = useState(detail.staff.primaryRole);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isSelf = detail.staff.id === context.staff.id;
  const canManage = context.permissions.includes('staff:manage');

  async function applyUpdate(payload: { role?: string; status?: 'ACTIVE' | 'SUSPENDED' | 'OFFBOARDED'; reason: string }) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/ops/staff/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffId: detail.staff.id,
          ...payload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.code === 'STEP_UP_REQUIRED') {
          throw new Error('Step-up passkey verification is required. Click "Step-Up" in the top bar first.');
        }
        throw new Error(json.error || 'Update failed.');
      }
      setReason('');
      setMessage('Staff record updated and audited.');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  }

  function handleRoleSubmit(e: FormEvent) {
    e.preventDefault();
    void applyUpdate({ role: newRole, reason });
  }

  return (
    <div className="space-y-6">
      <div
        className="grid gap-4 rounded-2xl border p-5 sm:grid-cols-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Email</p>
          <p className="mt-1 text-sm font-medium">{detail.staff.maskedEmail}</p>
        </div>
        <div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Primary Role</p>
          <p className="mt-1 text-sm font-semibold text-violet-300">{detail.staff.primaryRole}</p>
        </div>
        <div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Status</p>
          <p className="mt-1 text-sm font-medium">{detail.staff.status}</p>
        </div>
        <div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Passkeys Enrolled</p>
          <p className="mt-1 text-sm font-medium">{detail.staff.passkeyCount}</p>
        </div>
      </div>

      {canManage && (
        <div
          className="rounded-2xl border p-5 space-y-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">Role Assignment &amp; Lifecycle Controls</h2>
          {isSelf && (
            <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              Self-modification guard: you cannot change your own role or suspend/offboard your own account.
            </p>
          )}

          <form onSubmit={handleRoleSubmit} className="grid gap-3 sm:grid-cols-3 items-end">
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                Primary Role
              </label>
              <select
                value={newRole}
                disabled={isSelf}
                onChange={(e) => setNewRole(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none disabled:opacity-50"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                {STAFF_ROLE_CATALOG.map((r) => (
                  <option key={r.role} value={r.role}>
                    {r.label} ({r.role})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                Reason (min 5 chars)
              </label>
              <input
                type="text"
                required
                minLength={5}
                disabled={isSelf}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for role/status change…"
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none disabled:opacity-50"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={isSelf || busy || reason.trim().length < 5}
                className="rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-medium text-white disabled:opacity-40"
              >
                Update Role
              </button>
              {detail.staff.status === 'ACTIVE' ? (
                <button
                  type="button"
                  disabled={isSelf || busy || reason.trim().length < 5}
                  onClick={() => applyUpdate({ status: 'SUSPENDED', reason })}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200 disabled:opacity-40"
                >
                  Suspend
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSelf || busy || reason.trim().length < 5}
                  onClick={() => applyUpdate({ status: 'ACTIVE', reason })}
                  className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-200 disabled:opacity-40"
                >
                  Reinstate
                </button>
              )}
              <button
                type="button"
                disabled={isSelf || busy || reason.trim().length < 5 || detail.staff.status === 'OFFBOARDED'}
                onClick={() => applyUpdate({ status: 'OFFBOARDED', reason })}
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-200 disabled:opacity-40"
              >
                Offboard
              </button>
            </div>
          </form>

          {message && <p className="text-xs text-emerald-300">{message}</p>}
          {error && <p className="text-xs text-rose-400">{error}</p>}
        </div>
      )}

      <div
        className="rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="mb-3 text-sm font-semibold">Recent Staff Audit Events</h2>
        {detail.auditEvents.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            No audit events recorded for this staff member.
          </p>
        ) : (
          <ul className="space-y-2 text-xs">
            {detail.auditEvents.map((ev) => (
              <li key={ev.id} className="flex justify-between border-b pb-2 last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                <span className="font-medium">{ev.eventType} ({ev.outcome})</span>
                <span style={{ color: 'var(--text-secondary)' }}>{new Date(ev.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
