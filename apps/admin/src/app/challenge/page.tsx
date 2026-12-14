'use client';

import { startAuthentication } from '@simplewebauthn/browser';
import { useEffect, useState } from 'react';

export default function AdminChallengePage() {
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/session', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.authenticated) {
          window.location.assign('/login');
        } else if (data.session?.state === 'ACTIVE') {
          window.location.assign('/');
        } else if (data.session?.state === 'RECOVERY_REQUIRED') {
          window.location.assign('/recovery/passkey');
        } else if ((data.passkeyCount ?? 0) < 2) {
          window.location.assign('/enroll');
        }
      })
      .catch(() => setErrorMsg('Unable to check MFA session state.'));
  }, []);

  async function handleVerify() {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg('Requesting passkey challenge...');

    try {
      const optRes = await fetch('/api/auth/webauthn/auth/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'authentication' }),
      });
      if (!optRes.ok) {
        throw new Error('Could not obtain passkey challenge.');
      }
      const optionsJSON = await optRes.json();

      setStatusMsg('Verify with your registered passkey...');
      const assertion = await startAuthentication({ optionsJSON });

      const verifyRes = await fetch('/api/auth/webauthn/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'authentication', response: assertion }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok || !verifyData.verified) {
        throw new Error(verifyData.error || 'Passkey verification failed.');
      }

      setStatusMsg('Verified. Entering Admin Console...');
      window.location.assign('/');
    } catch (err) {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : 'Passkey verification failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-8">
      <section
        aria-labelledby="challenge-heading"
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
          Step 2 of 2 · WebAuthn
        </p>
        <h1
          id="challenge-heading"
          className="mt-1 text-xl font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Verify Your Passkey
        </h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Google Sign-In succeeded. Tap your hardware security key or passkey to activate your
          session.
        </p>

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
          onClick={handleVerify}
          disabled={busy}
          className="mt-6 min-h-[44px] w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition disabled:opacity-60"
          style={{ backgroundColor: 'var(--accent-primary)' }}
        >
          {busy ? 'Verifying...' : 'Verify with Passkey'}
        </button>
      </section>
    </main>
  );
}
