'use client';

import { useEffect, useState } from 'react';
import { AdminLogo } from '@/components/admin-logo';

export default function PasskeyMigrationRecoveryPage() {
  const [method, setMethod] = useState<'email_otp' | 'recovery_code'>('email_otp');
  const [rpId, setRpId] = useState<string>('admin.adzunova.tech');
  const [maskedEmail, setMaskedEmail] = useState<string | null>(null);
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/session', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.authenticated) {
          window.location.assign('/login');
          return;
        }
        if (data.webauthnRpId) setRpId(data.webauthnRpId);
        if (data.session?.state === 'ACTIVE') {
          window.location.assign('/');
        } else if (data.session?.state === 'ENROLLMENT_REQUIRED') {
          window.location.assign('/enroll');
        } else if (data.session?.state === 'MFA_PENDING') {
          window.location.assign('/challenge');
        }
      })
      .catch(() => setErrorMsg('Unable to check recovery session.'));
  }, []);

  async function handleSendOtp() {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/recovery/passkey/send-otp', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(
          data.errorCode === 'resend_cooldown'
            ? `Please wait ${data.retryAfterSeconds ?? 60}s before requesting another code.`
            : 'Unable to send recovery code. Try using a single-use recovery code instead.'
        );
      }
      setMaskedEmail(data.maskedDeliveryEmail || null);
      setOtpSent(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send verification code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/recovery/passkey/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, code }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Verification failed.');
      }
      window.location.assign('/enroll');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center px-4 py-10"
      style={{
        background:
          'radial-gradient(circle at 50% 0%, rgba(99, 57, 249, 0.14), transparent 55%), var(--bg-canvas)',
      }}
    >
      <div className="mb-6 flex flex-col items-center text-center">
        <AdminLogo size={40} />
      </div>

      <section
        aria-labelledby="migration-heading"
        className="w-full max-w-md rounded-2xl border p-6 shadow-xl sm:p-8"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <p
          className="text-xs font-semibold uppercase tracking-widest"
          style={{ color: 'var(--accent-pill-text)' }}
        >
          Verified Passkey Migration
        </p>
        <h1
          id="migration-heading"
          className="mt-1 text-xl font-bold"
          style={{ color: 'var(--text-primary)' }}
        >
          Re-Enroll Passkeys for {rpId}
        </h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Your existing passkeys belong to a prior domain and cannot verify on{' '}
          <strong>{rpId}</strong>. Verify account ownership below to enroll two new passkeys. Your
          previous credentials remain preserved until enrollment completes.
        </p>

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={() => {
              setMethod('email_otp');
              setCode('');
              setErrorMsg(null);
            }}
            className="flex-1 rounded-lg border px-3 py-2 text-xs font-semibold"
            style={{
              backgroundColor: method === 'email_otp' ? 'var(--accent-pill-bg)' : 'var(--bg-subtle)',
              borderColor: method === 'email_otp' ? 'var(--accent-pill-border)' : 'var(--border-subtle)',
              color: method === 'email_otp' ? 'var(--accent-pill-text)' : 'var(--text-secondary)',
            }}
          >
            Delivery Email OTP
          </button>
          <button
            type="button"
            onClick={() => {
              setMethod('recovery_code');
              setCode('');
              setErrorMsg(null);
            }}
            className="flex-1 rounded-lg border px-3 py-2 text-xs font-semibold"
            style={{
              backgroundColor: method === 'recovery_code' ? 'var(--accent-pill-bg)' : 'var(--bg-subtle)',
              borderColor: method === 'recovery_code' ? 'var(--accent-pill-border)' : 'var(--border-subtle)',
              color: method === 'recovery_code' ? 'var(--accent-pill-text)' : 'var(--text-secondary)',
            }}
          >
            Recovery Code
          </button>
        </div>

        {errorMsg && (
          <p
            role="alert"
            className="mt-4 rounded-xl border px-3.5 py-2.5 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--danger-bg)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger-text)',
            }}
          >
            {errorMsg}
          </p>
        )}

        {method === 'email_otp' && !otpSent ? (
          <div className="mt-5 space-y-3">
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              We will send a 6-digit verification code to your registered recovery email.
            </p>
            <button
              type="button"
              onClick={handleSendOtp}
              disabled={busy}
              className="h-11 w-full rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-sm font-bold text-white shadow-md disabled:opacity-50"
            >
              {busy ? 'Sending code...' : 'Send Ownership Code'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleVerify} className="mt-5 space-y-4">
            {method === 'email_otp' && maskedEmail && (
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Enter the 6-digit code sent to <strong>{maskedEmail}</strong>.
              </p>
            )}
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider">
                {method === 'email_otp' ? '6-Digit Verification Code' : 'Single-Use Recovery Code'}
              </span>
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={method === 'email_otp' ? '000000' : 'XXXX-XXXX-XXXX'}
                className="h-11 w-full rounded-xl border px-3.5 text-center font-mono text-base tracking-widest"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              />
            </label>

            <button
              type="submit"
              disabled={busy || code.trim().length < 6}
              className="h-11 w-full rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-sm font-bold text-white shadow-md disabled:opacity-50"
            >
              {busy ? 'Verifying...' : 'Verify & Continue to Passkey Enrollment'}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
