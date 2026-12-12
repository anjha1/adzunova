'use client';

import Link from 'next/link';
import { useState } from 'react';

export default function AdminForgotPasswordPage() {
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/password/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.status === 429) {
        throw new Error('Too many requests. Please wait a few minutes.');
      }
      setStep('reset');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send reset code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otpCode, newPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Password reset failed.');
      }
      setStep('done');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Password reset failed.');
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
      <section
        className="w-full max-w-[420px] rounded-2xl border p-6 shadow-2xl sm:p-7"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <p
          className="text-xs font-semibold uppercase tracking-widest"
          style={{ color: 'var(--accent-pill-text)' }}
        >
          Adzunova Admin Recovery
        </p>
        <h1 className="mt-1 text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
          {step === 'done' ? 'Password Updated' : 'Reset Staff Password'}
        </h1>
        <p className="mt-1.5 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {step === 'request'
            ? 'Enter your invited staff email to receive a 6-digit verification code.'
            : step === 'reset'
              ? `If an authorized account exists for ${email}, a 6-digit code was dispatched.`
              : 'Your password has been updated and all prior sessions were revoked.'}
        </p>

        {errorMsg && (
          <p
            role="alert"
            className="mt-4 rounded-lg border px-3.5 py-2.5 text-sm"
            style={{
              backgroundColor: 'var(--danger-bg)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger-text)',
            }}
          >
            {errorMsg}
          </p>
        )}

        {step === 'request' && (
          <form onSubmit={handleRequestOtp} className="mt-5 space-y-4">
            <label className="block">
              <span
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--text-secondary)' }}
              >
                Staff Email Address
              </span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@adzunova.tech"
                className="mt-1.5 w-full rounded-lg border px-3.5 py-2.5 text-sm"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              {busy ? 'Sending code...' : 'Send Verification Code'}
            </button>
          </form>
        )}

        {step === 'reset' && (
          <form onSubmit={handleResetPassword} className="mt-5 space-y-4">
            <label className="block">
              <span
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--text-secondary)' }}
              >
                6-Digit Verification Code
              </span>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="mt-1.5 w-full rounded-lg border px-3.5 py-2.5 text-center font-mono text-lg tracking-[0.4em]"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              />
            </label>

            <label className="block">
              <span
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--text-secondary)' }}
              >
                New Password (minimum 12 characters)
              </span>
              <input
                type="password"
                required
                minLength={12}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••••••"
                className="mt-1.5 w-full rounded-lg border px-3.5 py-2.5 text-sm"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              />
            </label>

            <button
              type="submit"
              disabled={busy || otpCode.length !== 6 || newPassword.length < 12}
              className="min-h-[44px] w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              {busy ? 'Resetting...' : 'Reset Password'}
            </button>
          </form>
        )}

        {step === 'done' && (
          <div className="mt-5">
            <Link
              href="/login"
              className="flex min-h-[44px] w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold text-white"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              Return to Admin Sign In
            </Link>
          </div>
        )}

        <footer
          className="mt-5 border-t pt-4 text-center text-xs"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <Link href="/login" className="hover:underline">
            ← Back to Sign In
          </Link>
        </footer>
      </section>
    </main>
  );
}
