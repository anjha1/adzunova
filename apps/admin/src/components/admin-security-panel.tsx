'use client';

import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import Link from 'next/link';
import { useState } from 'react';

export interface SecuritySummary {
  staff: {
    id: string;
    email: string;
    displayName: string;
    primaryRole: string;
  };
  stepUpActive: boolean;
  stepUpUntil: string | null;
  passkeys: Array<{
    id: string;
    credentialId: string;
    label: string;
    isHardwareKey: boolean;
    deviceType: string;
    lastUsedAt: string | null;
    createdAt: string;
  }>;
  sessions: Array<{
    id: string;
    isCurrent: boolean;
    userAgent: string;
    ipPrefix: string;
    createdAt: string;
    idleExpiresAt: string;
    expiresAt: string;
  }>;
}

export function AdminSecurityPanel({ initial }: { initial: SecuritySummary }) {
  const [summary, setSummary] = useState<SecuritySummary>(initial);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [newKeyLabel, setNewKeyLabel] = useState('Backup Hardware Key');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function refreshSummary() {
    const res = await fetch('/api/auth/security', { cache: 'no-store' });
    if (res.status === 401) {
      window.location.assign('/login');
      return;
    }
    if (res.ok) {
      setSummary(await res.json());
    }
  }

  async function handleStepUp() {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const optRes = await fetch('/api/auth/webauthn/auth/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'step_up' }),
      });
      if (!optRes.ok) throw new Error('Unable to start step-up challenge.');
      const optionsJSON = await optRes.json();
      const assertion = await startAuthentication({ optionsJSON });
      const verifyRes = await fetch('/api/auth/webauthn/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'step_up', response: assertion }),
      });
      const data = await verifyRes.json();
      if (!verifyRes.ok || !data.verified) {
        throw new Error(data.error || 'Step-up verification failed.');
      }
      setStatusMsg('Step-up verified for 5 minutes.');
      await refreshSummary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Step-up failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddPasskey() {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const optRes = await fetch('/api/auth/webauthn/register/options', {
        method: 'POST',
      });
      const optionsJSON = await optRes.json();
      if (!optRes.ok) {
        throw new Error(
          optionsJSON.errorCode === 'step_up_required'
            ? 'Verify Step-Up with your existing passkey first.'
            : optionsJSON.error || 'Could not start passkey registration.'
        );
      }
      const attestation = await startRegistration({ optionsJSON });
      const verifyRes = await fetch('/api/auth/webauthn/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          response: attestation,
          label: newKeyLabel,
          isHardwareKey: true,
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok || !verifyData.verified) {
        throw new Error(verifyData.error || 'Failed to add passkey.');
      }
      setStatusMsg('New passkey added.');
      await refreshSummary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to register passkey.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokePasskey(credentialId: string) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/auth/security/passkeys/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.errorCode === 'step_up_required'
            ? 'Verify Step-Up first before revoking a passkey.'
            : data.error || 'Could not revoke passkey.'
        );
      }
      setStatusMsg('Passkey revoked.');
      await refreshSummary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Revocation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeSession(targetSessionId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/security/sessions/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetSessionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to revoke session.');
      if (data.revokedCurrent) {
        window.location.assign('/login');
        return;
      }
      setStatusMsg('Session revoked.');
      await refreshSummary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to revoke session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateRecoveryCodes() {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/auth/recovery-codes', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.errorCode === 'step_up_required'
            ? 'Verify Step-Up first to regenerate recovery codes.'
            : data.error || 'Could not generate recovery codes.'
        );
      }
      setRecoveryCodes(data.codes ?? []);
      setStatusMsg('New single-use recovery codes generated. Store them offline immediately.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate codes.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href="/" className="text-xs font-medium underline" style={{ color: 'var(--accent-primary)' }}>
            ← Back to Admin Console
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">Security & Authenticators</h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {summary.staff.email} · {summary.staff.primaryRole}
          </p>
        </div>
        <button
          type="button"
          onClick={handleStepUp}
          disabled={busy}
          className="min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: 'var(--accent-primary)' }}
        >
          {summary.stepUpActive ? 'Refresh Step-Up (5m)' : 'Verify Step-Up'}
        </button>
      </header>

      {statusMsg && (
        <p
          role="status"
          className="rounded-lg border px-4 py-2.5 text-sm"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p
          role="alert"
          className="rounded-lg border px-4 py-2.5 text-sm"
          style={{
            backgroundColor: 'var(--danger-bg)',
            borderColor: 'var(--danger-border)',
            color: 'var(--danger-text)',
          }}
        >
          {errorMsg}
        </p>
      )}

      <section
        className="rounded-2xl border p-6"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-lg font-semibold">Enrolled Passkeys ({summary.passkeys.length})</h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Minimum 2 active passkeys are required at all times.
        </p>
        <ul className="mt-4 divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {summary.passkeys.map((pk) => (
            <li key={pk.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">
                  {pk.label}{' '}
                  {pk.isHardwareKey && (
                    <span className="ml-2 rounded border px-1.5 py-0.5 text-xs">Hardware Key</span>
                  )}
                </p>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Added {new Date(pk.createdAt).toLocaleDateString()} · Device: {pk.deviceType}
                </p>
              </div>
              <button
                type="button"
                disabled={busy || summary.passkeys.length <= 2}
                onClick={() => handleRevokePasskey(pk.credentialId)}
                className="min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--danger-bg)',
                  borderColor: 'var(--danger-border)',
                  color: 'var(--danger-text)',
                }}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-4 flex flex-wrap gap-3">
          <input
            type="text"
            value={newKeyLabel}
            onChange={(e) => setNewKeyLabel(e.target.value)}
            maxLength={80}
            aria-label="New passkey label"
            className="rounded-lg border px-3 py-2 text-sm"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          />
          <button
            type="button"
            onClick={handleAddPasskey}
            disabled={busy}
            className="min-h-[40px] rounded-lg border px-4 py-2 text-sm font-medium"
            style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
          >
            Add Passkey
          </button>
        </div>
      </section>

      <section
        className="rounded-2xl border p-6"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-lg font-semibold">Active Sessions ({summary.sessions.length} / 2)</h2>
        <ul className="mt-4 divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {summary.sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-medium">
                  {s.userAgent}{' '}
                  {s.isCurrent && (
                    <span className="ml-2 rounded border px-1.5 py-0.5 text-xs">Current</span>
                  )}
                </p>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Started {new Date(s.createdAt).toLocaleString()} · Idle expires{' '}
                  {new Date(s.idleExpiresAt).toLocaleTimeString()}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleRevokeSession(s.id)}
                className="min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section
        className="rounded-2xl border p-6"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-lg font-semibold">Single-Use Recovery Codes</h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Stored hashed on the server. Generating new codes invalidates all previous codes.
        </p>
        <button
          type="button"
          onClick={handleGenerateRecoveryCodes}
          disabled={busy}
          className="mt-4 min-h-[40px] rounded-lg border px-4 py-2 text-sm font-medium"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          Regenerate 8 Recovery Codes
        </button>

        {recoveryCodes && (
          <div
            className="mt-4 rounded-lg border p-4"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          >
            <p className="text-xs font-semibold uppercase" style={{ color: 'var(--warn-text)' }}>
              Shown once — save offline now
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-sm sm:grid-cols-4">
              {recoveryCodes.map((code) => (
                <code key={code}>{code}</code>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
