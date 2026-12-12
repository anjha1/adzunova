'use client';

import { startAuthentication } from '@simplewebauthn/browser';
import Link from 'next/link';
import { useState } from 'react';

interface ConsoleProps {
  staff: {
    id: string;
    email: string;
    displayName: string;
    primaryRole: string;
    status: string;
  };
  session: {
    id: string;
    stepUpActive: boolean;
    stepUpUntil: string | null;
    idleExpiresAt: string;
    expiresAt: string;
  };
  passkeyCount: number;
  activeSessionsCount: number;
}

export function AdminConsoleShell(props: ConsoleProps) {
  const [stepUpActive, setStepUpActive] = useState(props.session.stepUpActive);
  const [stepUpUntil, setStepUpUntil] = useState(props.session.stepUpUntil);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleStepUp() {
    setBusy(true);
    setMessage(null);
    try {
      const optRes = await fetch('/api/auth/webauthn/auth/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'step_up' }),
      });
      if (!optRes.ok) throw new Error('Unable to initiate step-up challenge.');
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
      setStepUpActive(true);
      setStepUpUntil(data.stepUpUntil);
      setMessage('Step-up authentication granted for 5 minutes.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Step-up failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout(everywhere: boolean) {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ everywhere }),
    });
    window.location.assign('/login');
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <header
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-6"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div>
          <p
            className="text-xs font-semibold uppercase tracking-widest"
            style={{ color: 'var(--text-secondary)' }}
          >
            Adzunova Operations · {props.staff.primaryRole}
          </p>
          <h1 className="mt-1 text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
            {props.staff.displayName}
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {props.staff.email}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/security"
            className="flex min-h-[40px] items-center rounded-lg border px-3.5 py-2 text-sm font-medium"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            Security
          </Link>
          <button
            type="button"
            onClick={handleStepUp}
            disabled={busy}
            className="min-h-[40px] rounded-lg border px-3.5 py-2 text-sm font-medium"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {stepUpActive ? 'Refresh Step-Up' : 'Verify Step-Up'}
          </button>
          <button
            type="button"
            onClick={() => handleLogout(false)}
            className="min-h-[40px] rounded-lg border px-3.5 py-2 text-sm font-medium"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            Sign Out
          </button>
          <button
            type="button"
            onClick={() => handleLogout(true)}
            className="min-h-[40px] rounded-lg border px-3.5 py-2 text-sm font-medium"
            style={{
              backgroundColor: 'var(--danger-bg)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger-text)',
            }}
          >
            Sign Out Everywhere
          </button>
        </div>
      </header>

      {message && (
        <p
          role="status"
          className="mt-4 rounded-lg border px-4 py-2.5 text-sm"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          {message}
        </p>
      )}

      <section className="mt-6 grid gap-4 sm:grid-cols-3">
        <div
          className="rounded-xl border p-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-xs uppercase" style={{ color: 'var(--text-secondary)' }}>
            Enrolled Passkeys
          </p>
          <p className="mt-1 text-2xl font-semibold">{props.passkeyCount}</p>
        </div>
        <div
          className="rounded-xl border p-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-xs uppercase" style={{ color: 'var(--text-secondary)' }}>
            Active Sessions
          </p>
          <p className="mt-1 text-2xl font-semibold">{props.activeSessionsCount} / 2</p>
        </div>
        <div
          className="rounded-xl border p-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-xs uppercase" style={{ color: 'var(--text-secondary)' }}>
            Step-Up Status
          </p>
          <p className="mt-1 text-sm font-semibold">
            {stepUpActive && stepUpUntil
              ? `Active until ${new Date(stepUpUntil).toLocaleTimeString()}`
              : 'Locked (Passkey tap required)'}
          </p>
        </div>
      </section>
    </main>
  );
}
