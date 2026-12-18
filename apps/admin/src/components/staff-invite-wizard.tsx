'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

export interface RoleCatalogEntry {
  role: string;
  label: string;
  description: string;
  privileged: boolean;
  requiresHardwareKey: boolean;
  incompatibleWith: string[];
  permissions: string[];
}

export const STAFF_ROLE_CATALOG: RoleCatalogEntry[] = [
  {
    role: 'SUPER_ADMIN',
    label: 'Super Admin',
    description:
      'Full operational visibility, staff & role governance, policy approval, and audited T3 reveal. Cannot self-approve privileged grants or approve own money requests.',
    privileged: true,
    requiresHardwareKey: true,
    incompatibleWith: [],
    permissions: [
      'dashboard:read',
      'brands:read',
      'brands:write',
      'creators:read',
      'creators:write',
      'staff:read',
      'staff:invite',
      'staff:approve',
      'staff:manage',
      'finance:read',
      'disputes:read',
      'audit:read',
      't3:reveal',
      'security:read',
    ],
  },
  {
    role: 'PLATFORM_ADMIN',
    label: 'Platform Admin',
    description:
      'Manages brand and creator account statuses, operational investigations, and escalations.',
    privileged: true,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: [
      'dashboard:read',
      'brands:read',
      'brands:write',
      'creators:read',
      'creators:write',
      'disputes:read',
      'audit:read',
      'security:read',
    ],
  },
  {
    role: 'VERIFICATION_REVIEWER',
    label: 'Verification Reviewer',
    description: 'Reviews brand onboarding and creator verification submissions.',
    privileged: false,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: ['dashboard:read', 'brands:read', 'brands:write', 'creators:read', 'creators:write', 'security:read'],
  },
  {
    role: 'VERIFICATION_LEAD',
    label: 'Verification Lead',
    description: 'Handles high-risk verification escalations, QA re-reviews, and authorized T3 evidence reveals.',
    privileged: true,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: [
      'dashboard:read',
      'brands:read',
      'brands:write',
      'creators:read',
      'creators:write',
      't3:reveal',
      'audit:read',
      'security:read',
    ],
  },
  {
    role: 'FINANCE_OPERATOR',
    label: 'Finance Operator',
    description: 'Reconciles provider payments and raises refund/release/payout requests. Incompatible with Finance Approver.',
    privileged: true,
    requiresHardwareKey: true,
    incompatibleWith: ['FINANCE_APPROVER'],
    permissions: ['dashboard:read', 'brands:read', 'creators:read', 'finance:read', 'security:read'],
  },
  {
    role: 'FINANCE_APPROVER',
    label: 'Finance Approver',
    description: 'Approves or rejects refund, release, and payout requests raised by Finance Operators. Incompatible with Finance Operator.',
    privileged: true,
    requiresHardwareKey: true,
    incompatibleWith: ['FINANCE_OPERATOR'],
    permissions: ['dashboard:read', 'brands:read', 'creators:read', 'finance:read', 'audit:read', 'security:read'],
  },
  {
    role: 'SUPPORT_AGENT',
    label: 'Support Agent',
    description: 'Reads masked brand and creator summaries to assist with support inquiries.',
    privileged: false,
    requiresHardwareKey: false,
    incompatibleWith: [],
    permissions: ['dashboard:read', 'brands:read', 'creators:read', 'disputes:read', 'security:read'],
  },
];

export function StaffInviteWizard({
  context,
  onClose,
}: {
  context: AuthenticatedAdminContext;
  onClose: () => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [deliveryEmail, setDeliveryEmail] = useState('');
  const [role, setRole] = useState('VERIFICATION_REVIEWER');
  const [reason, setReason] = useState('');
  const [conflictAcknowledged, setConflictAcknowledged] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<{
    invitationId: string;
    status: string;
    requiresDualApproval: boolean;
    inviteUrl?: string;
    expiresAt: string;
  } | null>(null);

  const selectedRoleDef = STAFF_ROLE_CATALOG.find((r) => r.role === role) ?? STAFF_ROLE_CATALOG[2];

  const isValidCompanyEmail = /^[^\s@]+@adzunova\.tech$/i.test(email.trim());

  async function handleDispatchInvite() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/ops/staff/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          displayName: displayName.trim(),
          deliveryEmail: deliveryEmail.trim() || undefined,
          role,
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'STEP_UP_REQUIRED') {
          throw new Error('Step-up passkey verification is required. Click "Step-Up" in the top bar first.');
        }
        throw new Error(data.error || 'Failed to create staff invitation.');
      }
      setInviteResult(data);
      setStep(5);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invitation failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 py-6 overflow-y-auto">
      <div
        className="w-full max-w-2xl rounded-2xl border p-6 shadow-2xl space-y-5"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <h2 className="text-lg font-semibold">Invite Portal Staff</h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Step {step} of 5 · Invite-only @adzunova.tech onboarding
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border px-2.5 py-1 text-xs"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Close
          </button>
        </div>

        {/* Step Indicator */}
        <div className="grid grid-cols-5 gap-1.5 text-[10px] font-medium text-center">
          {['1. Identity', '2. Role & Scope', '3. SoD Review', '4. Step-Up & Send', '5. Onboarding'].map((lbl, idx) => (
            <div
              key={lbl}
              className={`rounded-md py-1.5 ${
                step === idx + 1
                  ? 'bg-violet-600 text-white'
                  : step > idx + 1
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-white/5 opacity-60'
              }`}
            >
              {lbl}
            </div>
          ))}
        </div>

        {/* Step 1: Identity & Domain Check */}
        {step === 1 && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium mb-1">Staff Login Email (@adzunova.tech required)</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@adzunova.tech"
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
              {email && !isValidCompanyEmail && (
                <p className="mt-1 text-xs text-rose-400">
                  Staff login email must belong to @adzunova.tech.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Full Display Name</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g., Priya Sharma"
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Notification / OTP Delivery Email (optional)</label>
              <input
                type="email"
                value={deliveryEmail}
                onChange={(e) => setDeliveryEmail(e.target.value)}
                placeholder="Optional separate inbox for OTPs & alerts"
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={!isValidCompanyEmail || displayName.trim().length < 2}
                onClick={() => setStep(2)}
                className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white disabled:opacity-40"
              >
                Continue to Role &amp; Scope
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Role Selection + Permission Preview */}
        {step === 2 && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium mb-1">Assign Primary Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                {STAFF_ROLE_CATALOG.map((r) => (
                  <option key={r.role} value={r.role}>
                    {r.label} ({r.role}){r.privileged ? ' · Privileged (Dual-Approval)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div
              className="rounded-xl border p-4 space-y-2"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{selectedRoleDef.label}</span>
                {selectedRoleDef.privileged && (
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    Privileged · Dual Approval Required
                  </span>
                )}
              </div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {selectedRoleDef.description}
              </p>
              <div className="pt-2">
                <p className="text-[11px] font-medium mb-1">Granted Permissions:</p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedRoleDef.permissions.map((p) => (
                    <span key={p} className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px]">
                      {p}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="rounded-lg border px-3 py-2 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white"
              >
                Continue to SoD Review
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Separation of Duties & Conflict Review */}
        {step === 3 && (
          <div className="space-y-4">
            <div
              className="rounded-xl border p-4 space-y-2 text-xs"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <p className="font-semibold">Separation of Duties (SoD) &amp; Security Checks</p>
              <ul className="list-disc pl-4 space-y-1" style={{ color: 'var(--text-secondary)' }}>
                <li>
                  Target identity: <strong>{email}</strong> ({displayName})
                </li>
                <li>
                  Hardware passkey required: <strong>{selectedRoleDef.requiresHardwareKey ? 'Yes' : 'Standard WebAuthn'}</strong>
                </li>
                <li>
                  Incompatible roles:{' '}
                  <strong>
                    {selectedRoleDef.incompatibleWith.length > 0
                      ? selectedRoleDef.incompatibleWith.join(', ')
                      : 'None'}
                  </strong>
                </li>
                <li>
                  Dual approval:{' '}
                  <strong>
                    {selectedRoleDef.privileged
                      ? 'Required — a second Super Admin must approve before invite dispatch'
                      : 'Not required for non-privileged role'}
                  </strong>
                </li>
              </ul>
            </div>

            <label className="flex items-start gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={conflictAcknowledged}
                onChange={(e) => setConflictAcknowledged(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I confirm this staff member has no undisclosed conflict of interest and requires least-privilege access for{' '}
                <strong>{selectedRoleDef.label}</strong>.
              </span>
            </label>

            <div>
              <label className="block text-xs font-medium mb-1">Business Justification / Ticket Reference (min 5 chars)</label>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                placeholder="e.g., Onboarding new verification reviewer for Q4 creator queue"
                className="w-full rounded-lg border p-2.5 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rounded-lg border px-3 py-2 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Back
              </button>
              <button
                type="button"
                disabled={!conflictAcknowledged || reason.trim().length < 5}
                onClick={() => setStep(4)}
                className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white disabled:opacity-40"
              >
                Continue to Step-Up &amp; Dispatch
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Step-Up Confirmation & Dispatch */}
        {step === 4 && (
          <div className="space-y-4">
            <div
              className="rounded-xl border p-4 text-xs space-y-2"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <p>
                <strong>Invitee:</strong> {displayName} ({email})
              </p>
              <p>
                <strong>Role:</strong> {selectedRoleDef.label} ({role})
              </p>
              <p>
                <strong>Step-Up Status:</strong>{' '}
                <span className={context.session.stepUpActive ? 'text-emerald-300' : 'text-amber-300'}>
                  {context.session.stepUpActive
                    ? 'Active'
                    : 'Inactive — click Step-Up in the top bar before submitting if required'}
                </span>
              </p>
            </div>

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="rounded-lg border px-3 py-2 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleDispatchInvite}
                className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {busy ? 'Creating Invitation…' : 'Confirm & Create Invitation'}
              </button>
            </div>
          </div>
        )}

        {/* Step 5: Onboarding Tracker */}
        {step === 5 && inviteResult && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs space-y-2">
              <p className="text-sm font-semibold text-emerald-200">
                {inviteResult.requiresDualApproval
                  ? 'Invitation Queued for Dual Approval'
                  : 'Single-Use Invitation Created'}
              </p>
              <p>
                <strong>Invitation ID:</strong> <span className="font-mono">{inviteResult.invitationId}</span>
              </p>
              <p>
                <strong>Status:</strong> {inviteResult.status}
              </p>
              <p>
                <strong>Expires:</strong> {new Date(inviteResult.expiresAt).toLocaleString()}
              </p>
              {inviteResult.inviteUrl && (
                <div className="pt-2">
                  <p className="font-medium mb-1">One-Time Onboarding Link:</p>
                  <code className="block break-all rounded bg-black/40 p-2 text-[11px]">
                    {inviteResult.inviteUrl}
                  </code>
                </div>
              )}
              {inviteResult.requiresDualApproval && (
                <p className="text-amber-200">
                  Because {role} is a privileged role, another Super Admin must approve this invitation in the Invitations tab before the onboarding token is issued.
                </p>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
