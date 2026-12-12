'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AdminLogo } from '@/components/admin-logo';

function getPasswordStrength(pass: string) {
  if (!pass) {
    return {
      score: 0,
      label: '',
      barColor: '#334155',
      textColor: '#94a3b8',
      percent: 0,
      checks: { length: false, case: false, number: false, special: false },
    };
  }

  const hasLength = pass.length >= 12;
  const hasCase = /[a-z]/.test(pass) && /[A-Z]/.test(pass);
  const hasNumber = /[0-9]/.test(pass);
  const hasSpecial = /[^A-Za-z0-9]/.test(pass);

  let score = 0;
  if (hasLength) score++;
  if (hasCase) score++;
  if (hasNumber) score++;
  if (hasSpecial) score++;

  if (score <= 1) {
    return {
      score: 1,
      label: 'Weak',
      barColor: '#ef4444',
      textColor: '#f87171',
      percent: 25,
      checks: { length: hasLength, case: hasCase, number: hasNumber, special: hasSpecial },
    };
  }
  if (score === 2) {
    return {
      score: 2,
      label: 'Fair',
      barColor: '#f97316',
      textColor: '#fb923c',
      percent: 50,
      checks: { length: hasLength, case: hasCase, number: hasNumber, special: hasSpecial },
    };
  }
  if (score === 3) {
    return {
      score: 3,
      label: 'Good',
      barColor: '#6366f1',
      textColor: '#818cf8',
      percent: 75,
      checks: { length: hasLength, case: hasCase, number: hasNumber, special: hasSpecial },
    };
  }
  return {
    score: 4,
    label: 'Strong',
    barColor: '#10b981',
    textColor: '#34d399',
    percent: 100,
    checks: { length: hasLength, case: hasCase, number: hasNumber, special: hasSpecial },
  };
}

export default function AdminForgotPasswordPage() {
  const router = useRouter();
  const [step, setStep] = useState<'EMAIL' | 'VERIFY_OTP' | 'NEW_PASSWORD' | 'SUCCESS'>('EMAIL');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(60);
  const [canResend, setCanResend] = useState(false);

  const strength = getPasswordStrength(newPassword);

  useEffect(() => {
    if (step !== 'VERIFY_OTP' || countdown <= 0) return;
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          setCanResend(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [step, countdown]);

  async function handleSendCode(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/password/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      if (res.status === 429) {
        throw new Error('Too many requests. Please wait a few minutes.');
      }
      setStep('VERIFY_OTP');
      setCountdown(60);
      setCanResend(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send recovery code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (otpCode.trim().length !== 6) {
      setErrorMsg('Please enter the 6-digit verification code.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/password/verify-reset-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          otpCode: otpCode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.resetToken) {
        throw new Error(data.error || 'Invalid or expired verification code.');
      }
      setResetToken(data.resetToken);
      setStep('NEW_PASSWORD');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Code verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendCode() {
    if (!canResend || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/password/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      if (res.status === 429) {
        throw new Error('Too many requests. Please wait.');
      }
      setCountdown(60);
      setCanResend(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to resend code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSetPassword(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (newPassword.length < 12) {
      setErrorMsg('Admin password must be at least 12 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          resetToken,
          newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to update password.');
      }
      setStep('SUCCESS');
      setTimeout(() => {
        router.push('/login');
      }, 2000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center px-4 py-12"
      style={{
        background:
          'radial-gradient(circle at 50% 0%, rgba(99, 57, 249, 0.14), transparent 55%), var(--bg-canvas)',
      }}
    >
      <div className="mb-7 flex flex-col items-center text-center">
        <div className="mb-4">
          <AdminLogo size={40} />
        </div>
        <span
          className="rounded-full border px-3 py-1 text-xs font-bold"
          style={{
            backgroundColor: 'var(--accent-pill-bg)',
            borderColor: 'var(--accent-pill-border)',
            color: 'var(--accent-pill-text)',
          }}
        >
          Operations Portal
        </span>
        <h1
          className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl"
          style={{ color: 'var(--text-primary)' }}
        >
          Reset Password
        </h1>
        <p className="mt-2 max-w-sm text-sm" style={{ color: 'var(--text-secondary)' }}>
          {step === 'EMAIL'
            ? 'Enter your staff email to receive a secure 6-digit recovery code.'
            : step === 'VERIFY_OTP'
              ? `Enter the 6-digit verification code sent to ${email}.`
              : step === 'NEW_PASSWORD'
                ? 'Verification successful! Set your new staff password.'
                : 'Your password has been updated and prior sessions revoked.'}
        </p>
      </div>

      <section
        className="w-full max-w-md rounded-2xl border p-6 shadow-xl sm:p-8"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {errorMsg && (
          <p
            role="alert"
            className="mb-4 rounded-xl border px-3.5 py-2.5 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--danger-bg)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger-text)',
            }}
          >
            {errorMsg}
          </p>
        )}

        {step === 'EMAIL' && (
          <form onSubmit={handleSendCode} className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider">
                Staff Email
              </span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@adzunova.tech"
                className="h-11 w-full rounded-xl border px-3.5 text-sm outline-none focus:ring-2"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="h-11 w-full rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-sm font-bold text-white shadow-md transition hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
            >
              {busy ? 'Sending code...' : 'Send Recovery Code'}
            </button>

            <div
              className="border-t pt-3 text-center text-xs"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              Remember your password?{' '}
              <Link href="/login" className="font-bold hover:underline" style={{ color: 'var(--accent-pill-text)' }}>
                Sign In
              </Link>
            </div>
          </form>
        )}

        {step === 'VERIFY_OTP' && (
          <form onSubmit={handleVerifyCode} className="space-y-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider">6-Digit Reset Code</span>
                <button
                  type="button"
                  onClick={() => setStep('EMAIL')}
                  className="text-xs hover:underline"
                  style={{ color: 'var(--accent-pill-text)' }}
                >
                  Change email
                </button>
              </div>
              <input
                type="text"
                required
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="e.g. 586917"
                className="h-12 w-full rounded-xl border px-3.5 text-center font-mono text-lg tracking-widest outline-none focus:ring-2"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              />
            </div>

            <button
              type="submit"
              disabled={busy || otpCode.trim().length !== 6}
              className="h-11 w-full rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-sm font-bold text-white shadow-md transition hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
            >
              {busy ? 'Verifying code...' : 'Verify Code'}
            </button>

            <div
              className="flex items-center justify-between pt-2 text-xs"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>Didn&apos;t receive code?</span>
              <button
                type="button"
                onClick={handleResendCode}
                disabled={!canResend || busy}
                className="font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{ color: canResend ? 'var(--accent-pill-text)' : 'var(--text-secondary)' }}
              >
                {canResend ? 'Resend Code' : `Resend in ${countdown}s`}
              </button>
            </div>
          </form>
        )}

        {step === 'NEW_PASSWORD' && (
          <form onSubmit={handleSetPassword} className="space-y-4">
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-2.5 text-xs font-semibold text-emerald-400">
              ✓ Code verified successfully. Choose your new password.
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-bold uppercase tracking-wider">New Password</label>
                {newPassword && (
                  <span className="text-xs font-bold" style={{ color: strength.textColor }}>
                    {strength.label}
                  </span>
                )}
              </div>
              <input
                type="password"
                required
                minLength={12}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 12 characters"
                className="h-11 w-full rounded-xl border px-3.5 text-sm outline-none focus:ring-2"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              />
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full transition-all"
                  style={{ width: `${strength.percent}%`, backgroundColor: strength.barColor }}
                />
              </div>
              <ul className="mt-2 grid grid-cols-2 gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <li>{strength.checks.length ? '✓' : '○'} 12+ characters</li>
                <li>{strength.checks.case ? '✓' : '○'} Upper & lowercase</li>
                <li>{strength.checks.number ? '✓' : '○'} Number</li>
                <li>{strength.checks.special ? '✓' : '○'} Special symbol</li>
              </ul>
            </div>

            <label className="block">
              <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider">
                Confirm Password
              </span>
              <input
                type="password"
                required
                minLength={12}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="h-11 w-full rounded-xl border px-3.5 text-sm outline-none focus:ring-2"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              />
            </label>

            <button
              type="submit"
              disabled={busy || newPassword.length < 12 || newPassword !== confirmPassword}
              className="h-11 w-full rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-sm font-bold text-white shadow-md transition hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
            >
              {busy ? 'Updating password...' : 'Update Password'}
            </button>
          </form>
        )}

        {step === 'SUCCESS' && (
          <div className="space-y-4 text-center">
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 text-sm font-semibold text-emerald-400">
              Password updated! Redirecting to sign-in...
            </div>
            <Link
              href="/login"
              className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-sm font-bold text-white"
            >
              Sign In Now
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
