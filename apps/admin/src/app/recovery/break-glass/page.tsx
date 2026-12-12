'use client';

import { useState } from 'react';

export default function BreakGlassRecoveryPage() {
  const [secretA, setSecretA] = useState('');
  const [secretB, setSecretB] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/auth/break-glass', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretA, secretB, reason }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Break-glass activation denied.');
      }
      window.location.assign('/');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Break-glass activation failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-8">
      <section
        aria-labelledby="bg-heading"
        className="w-full max-w-md rounded-2xl border p-6 shadow-sm sm:p-8"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <p
          className="text-xs font-semibold uppercase tracking-widest"
          style={{ color: 'var(--warn-text)' }}
        >
          Dual-Custodian Emergency Access
        </p>
        <h1
          id="bg-heading"
          className="mt-1 text-xl font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Break-Glass Activation
        </h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Activation requires both offline custodian shares, creates an incident immediately, alerts
          all Super Admins, and expires automatically after 2 hours.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <label className="block text-sm">
            <span className="font-medium">Custodian A Sealed Share</span>
            <input
              type="password"
              required
              value={secretA}
              onChange={(e) => setSecretA(e.target.value)}
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            />
          </label>
          <label className="block text-sm">
            <span className="font-medium">Custodian B Sealed Share</span>
            <input
              type="password"
              required
              value={secretB}
              onChange={(e) => setSecretB(e.target.value)}
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            />
          </label>
          <label className="block text-sm">
            <span className="font-medium">Incident Reason (minimum 10 characters)</span>
            <textarea
              required
              minLength={10}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            />
          </label>

          {errorMsg && (
            <p
              role="alert"
              className="rounded-lg border px-3 py-2 text-sm"
              style={{
                backgroundColor: 'var(--danger-bg)',
                borderColor: 'var(--danger-border)',
                color: 'var(--danger-text)',
              }}
            >
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            {busy ? 'Activating...' : 'Activate 2-Hour Break-Glass Session'}
          </button>
        </form>
      </section>
    </main>
  );
}
