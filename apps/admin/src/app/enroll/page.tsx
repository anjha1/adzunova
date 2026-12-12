'use client';

import { startRegistration } from '@simplewebauthn/browser';
import { useEffect, useState } from 'react';

export default function AdminEnrollPage() {
  const [passkeyCount, setPasskeyCount] = useState<number>(0);
  const [label, setLabel] = useState('Primary Hardware Key');
  const [isHardwareKey, setIsHardwareKey] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/auth/session', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.authenticated) {
          window.location.assign('/login');
          return;
        }
        setPasskeyCount(data.passkeyCount ?? 0);
        if ((data.passkeyCount ?? 0) >= 2 && data.session?.state === 'ACTIVE') {
          window.location.assign('/');
        }
      })
      .catch(() => setErrorMsg('Unable to load enrollment session.'));
  }, []);

  async function handleEnroll() {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg('Preparing WebAuthn registration challenge...');

    try {
      const optRes = await fetch('/api/auth/webauthn/register/options', {
        method: 'POST',
      });
      if (!optRes.ok) {
        throw new Error('Could not obtain registration options.');
      }
      const optionsJSON = await optRes.json();

      setStatusMsg('Tap your security key or complete passkey prompt...');
      const attestation = await startRegistration({ optionsJSON });

      const verifyRes = await fetch('/api/auth/webauthn/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          response: attestation,
          label,
          isHardwareKey,
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok || !verifyData.verified) {
        throw new Error(verifyData.error || 'Passkey verification failed.');
      }

      const nextCount = verifyData.passkeyCount ?? passkeyCount + 1;
      setPasskeyCount(nextCount);
      setLabel('Backup Passkey');

      if (verifyData.activated || nextCount >= 2) {
        setStatusMsg('Enrollment complete. Entering Admin Console...');
        window.location.assign('/');
      } else {
        setStatusMsg('First passkey enrolled. Register a second backup passkey to continue.');
      }
    } catch (err) {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : 'Passkey enrollment failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-8">
      <section
        aria-labelledby="enroll-heading"
        className="w-full max-w-md rounded-2xl border p-6 shadow-sm sm:p-8"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <p
          className="text-xs font-semibold uppercase tracking-widest"
          style={{ color: 'var(--text-secondary)' }}
        >
          Mandatory Second Factor ({Math.min(passkeyCount, 2)} / 2 Enrolled)
        </p>
        <h1
          id="enroll-heading"
          className="mt-1 text-xl font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Enroll Admin Passkeys
        </h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Register at least two passkeys before accessing the Adzunova Admin Console. Super Admins
          must enroll a hardware security key.
        </p>

        <div className="mt-5 space-y-4">
          <label className="block text-sm">
            <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
              Authenticator Label
            </span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={80}
              className="mt-1.5 w-full rounded-lg border px-3 py-2 text-sm"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          <label className="flex items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={isHardwareKey}
              onChange={(e) => setIsHardwareKey(e.target.checked)}
              className="h-4 w-4"
            />
            <span style={{ color: 'var(--text-primary)' }}>
              This is a dedicated hardware security key
            </span>
          </label>
        </div>

        {statusMsg && (
          <p
            role="status"
            aria-live="polite"
            className="mt-4 rounded-lg border px-3 py-2 text-sm"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {statusMsg}
          </p>
        )}

        {errorMsg && (
          <p
            role="alert"
            className="mt-4 rounded-lg border px-3 py-2 text-sm"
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
          type="button"
          onClick={handleEnroll}
          disabled={busy}
          className="mt-6 min-h-[44px] w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition disabled:opacity-60"
          style={{ backgroundColor: 'var(--accent-primary)' }}
        >
          {busy ? 'Waiting for passkey...' : `Enroll Passkey (${Math.min(passkeyCount + 1, 2)} of 2)`}
        </button>
      </section>
    </main>
  );
}
