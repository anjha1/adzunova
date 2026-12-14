'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AdminLogo } from '@/components/admin-logo';

export type LoginUiState =
  | 'idle'
  | 'loading'
  | 'redirecting'
  | 'otp_required'
  | 'denied'
  | 'rate_limited'
  | 'suspended'
  | 'invite_invalid'
  | 'maintenance'
  | 'google_unreachable'
  | 'passkey_required'
  | 'enrollment_required';

interface StatusBanner {
  tone: 'danger' | 'warn' | 'info';
  title: string;
  detail: string;
}

const STATE_BANNERS: Partial<Record<LoginUiState, StatusBanner>> = {
  denied: {
    tone: 'danger',
    title: 'Access denied',
    detail: 'Invalid credentials or this account is not authorized for the Admin Console.',
  },
  rate_limited: {
    tone: 'warn',
    title: 'Too many attempts',
    detail: 'Please wait a few minutes before attempting to sign in again.',
  },
  suspended: {
    tone: 'danger',
    title: 'Access unavailable',
    detail: 'Sign-in could not be completed. Contact a Super Admin if you believe this is an error.',
  },
  invite_invalid: {
    tone: 'warn',
    title: 'Invitation invalid or expired',
    detail: 'This staff invitation has expired or has already been used.',
  },
  maintenance: {
    tone: 'info',
    title: 'Gateway maintenance',
    detail: 'The admin gateway is temporarily in maintenance mode.',
  },
  google_unreachable: {
    tone: 'warn',
    title: 'Google Sign-In unavailable',
    detail:
      'Google identity verification is unreachable. Use staff email + password or break-glass recovery.',
  },
  passkey_required: {
    tone: 'info',
    title: 'Passkey verification required',
    detail: 'Complete your registered passkey challenge to establish your admin session.',
  },
  enrollment_required: {
    tone: 'info',
    title: 'Passkey enrollment required',
    detail: 'Enroll at least two passkeys before entering the Admin Console.',
  },
};

export function AdminLoginCard({
  initialState = 'idle',
  inviteToken,
}: {
  initialState?: LoginUiState;
  inviteToken?: string;
}) {
  const [uiState, setUiState] = useState<LoginUiState>(initialState);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [maskedDeliveryEmail, setMaskedDeliveryEmail] = useState<string | null>(null);
  const [resendCountdown, setResendCountdown] = useState(60);
  const [inlineError, setInlineError] = useState<string | null>(null);

  useEffect(() => {
    if (uiState !== 'otp_required' || resendCountdown <= 0) return;
    const timer = setInterval(() => {
      setResendCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    async function handleResendOtp() {
    if (isBusy || resendCountdown > 0) return;
    setInlineError(null);
    setUiState('loading');
    try {
      const res = await fetch('/api/auth/password/resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setUiState('otp_required');
        setInlineError(
          data.errorCode === 'resend_cooldown'
            ? `Please wait ${data.retryAfterSeconds ?? 60}s before resending.`
            : 'Email OTP delivery failed. Check BREVO_API_KEY / SMTP config.'
        );
        return;
      }
      setResendCountdown(60);
      setUiState('otp_required');
    } catch {
      setUiState('otp_required');
      setInlineError('Could not resend verification code.');
    }
  }

  return () => clearInterval(timer);
  }, [uiState, resendCountdown]);

  const isBusy = uiState === 'loading' || uiState === 'redirecting' || uiState === 'maintenance';
  const banner = STATE_BANNERS[uiState];

  function handleGoogleSignIn() {
    if (isBusy) return;
    setInlineError(null);
    setUiState('redirecting');
    const params = new URLSearchParams();
    if (inviteToken) {
      params.set('invite', inviteToken);
    }
    const query = params.toString();
    window.location.assign(`/api/auth/google/init${query ? `?${query}` : ''}`);
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isBusy) return;
    setInlineError(null);
    setUiState('loading');

    try {
      const res = await fetch('/api/auth/password/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.errorCode === 'resend_cooldown') {
          setUiState('otp_required');
          setInlineError(
            `Please wait ${data.retryAfterSeconds ?? 60}s before requesting a new code.`
          );
        } else if (res.status === 429 || data.errorCode === 'rate_limited') {
          setUiState('rate_limited');
        } else if (data.errorCode === 'suspended') {
          setUiState('suspended');
        } else if (res.status === 503 || data.errorCode === 'email_unavailable') {
          setUiState('idle');
          setInlineError('Email OTP delivery failed. Check BREVO_API_KEY / SMTP config on admin-api.');
        } else {
          setUiState('idle');
          setInlineError('Invalid staff email or password.');
        }
        return;
      }
      setMaskedDeliveryEmail(data.maskedDeliveryEmail || null);
      setResendCountdown(60);
      setUiState('otp_required');
    } catch {
      setUiState('idle');
      setInlineError('Authentication service unavailable. Please try again.');
    }
  }

  async function handleOtpSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isBusy) return;
    setInlineError(null);
    setUiState('loading');

    try {
      const res = await fetch('/api/auth/password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otpCode }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.nextPath) {
        setUiState('otp_required');
        setInlineError(
          res.status === 429
            ? 'Too many OTP attempts. Please wait before trying again.'
            : 'Invalid or expired 6-digit verification code.'
        );
        return;
      }
      window.location.assign(data.nextPath);
    } catch {
      setUiState('otp_required');
      setInlineError('Could not verify OTP. Please try again.');
    }
  }

  async function handleResendOtp() {
    if (isBusy || resendCountdown > 0) return;
    setInlineError(null);
    setUiState('loading');
    try {
      const res = await fetch('/api/auth/password/resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setUiState('otp_required');
        setInlineError(
          data.errorCode === 'resend_cooldown'
            ? `Please wait ${data.retryAfterSeconds ?? 60}s before resending.`
            : 'Email OTP delivery failed. Check BREVO_API_KEY / SMTP config.'
        );
        return;
      }
      setResendCountdown(60);
      setUiState('otp_required');
    } catch {
      setUiState('otp_required');
      setInlineError('Could not resend verification code.');
    }
  }

  return (
    <main
      className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-10"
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
          id="admin-gateway-heading"
          className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl"
          style={{ color: 'var(--text-primary)' }}
        >
          Welcome Back
        </h1>
        <p className="mt-2 max-w-sm text-sm" style={{ color: 'var(--text-secondary)' }}>
          Authorized personnel only. Activity is monitored and passkey-verified.
        </p>
      </div>

      <section
        aria-labelledby="admin-gateway-heading"
        className="w-full max-w-[420px] rounded-2xl border p-6 shadow-2xl sm:p-7"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {banner && (
          <div
            role="status"
            aria-live="polite"
            className="mb-5 rounded-lg border px-3.5 py-3 text-sm"
            style={{
              backgroundColor:
                banner.tone === 'danger'
                  ? 'var(--danger-bg)'
                  : banner.tone === 'warn'
                    ? 'var(--warn-bg)'
                    : 'var(--bg-subtle)',
              borderColor:
                banner.tone === 'danger'
                  ? 'var(--danger-border)'
                  : banner.tone === 'warn'
                    ? 'var(--warn-border)'
                    : 'var(--border-subtle)',
              color:
                banner.tone === 'danger'
                  ? 'var(--danger-text)'
                  : banner.tone === 'warn'
                    ? 'var(--warn-text)'
                    : 'var(--text-primary)',
            }}
          >
            <p className="font-semibold">{banner.title}</p>
            <p className="mt-1 opacity-95">{banner.detail}</p>
            {uiState === 'google_unreachable' && (
              <p className="mt-2 text-xs font-medium">
                Break-glass custody route:{' '}
                <Link href="/recovery/break-glass" className="underline">
                  /recovery/break-glass
                </Link>
              </p>
            )}
          </div>
        )}

        {inlineError && (
          <p
            role="alert"
            className="mb-5 rounded-lg border px-3.5 py-2.5 text-sm"
            style={{
              backgroundColor: 'var(--danger-bg)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger-text)',
            }}
          >
            {inlineError}
          </p>
        )}

        {uiState === 'otp_required' ? (
          <form onSubmit={handleOtpSubmit} className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">Enter 6-Digit Email Code</h2>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                We sent a verification code to{' '}
                <strong>{maskedDeliveryEmail || 'your recovery email'}</strong>. It expires in 5
                minutes.
              </p>
            </div>

            <label className="block">
              <span
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--text-secondary)' }}
              >
                Verification Code
              </span>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                autoFocus
                placeholder="000000"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="mt-1.5 w-full rounded-lg border px-3.5 py-2.5 text-center font-mono text-lg tracking-[0.4em]"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>

            <button
              type="submit"
              disabled={isBusy || otpCode.length !== 6}
              className="min-h-[44px] w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition disabled:opacity-60"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              {isBusy ? 'Verifying...' : 'Verify & Continue to Passkey'}
            </button>

            <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={isBusy || resendCountdown > 0}
                className="font-medium underline disabled:cursor-not-allowed disabled:opacity-50"
                style={{ color: resendCountdown === 0 ? 'var(--accent-pill-text)' : 'var(--text-secondary)' }}
              >
                {resendCountdown > 0 ? `Resend in ${resendCountdown}s` : 'Resend code'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOtpCode('');
                  setInlineError(null);
                  setUiState('idle');
                }}
                className="font-medium underline"
              >
                Back to sign-in
              </button>
            </div>
          </form>
        ) : (
          <>
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={isBusy}
              className="flex min-h-[44px] w-full items-center justify-center gap-3 rounded-lg border px-4 py-2.5 text-sm font-medium transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              style={{
                backgroundColor: 'var(--google-btn-bg)',
                color: 'var(--google-btn-text)',
                borderColor: 'var(--google-btn-border)',
                outlineColor: 'var(--accent-primary)',
              }}
            >
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>
                {uiState === 'redirecting' ? 'Redirecting to Google...' : 'Continue with Google'}
              </span>
            </button>

            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1" style={{ backgroundColor: 'var(--border-subtle)' }} />
              <span
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: 'var(--text-secondary)' }}
              >
                OR WITH STAFF EMAIL
              </span>
              <div className="h-px flex-1" style={{ backgroundColor: 'var(--border-subtle)' }} />
            </div>

            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <label className="block">
                <span
                  className="text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Email Address
                </span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="name@adzunova.tech"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border px-3.5 py-2.5 text-sm outline-none focus:ring-2"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>

              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="admin-password"
                    className="text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Password
                  </label>
                  <Link
                    href="/forgot-password"
                    className="text-xs font-medium hover:underline"
                    style={{ color: 'var(--accent-pill-text)' }}
                  >
                    Forgot password?
                  </Link>
                </div>
                <div className="relative mt-1.5">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    placeholder="••••••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border px-3.5 py-2.5 pr-16 text-sm outline-none focus:ring-2"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="min-h-[44px] w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-95 disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent-primary)' }}
              >
                {uiState === 'loading' ? 'Verifying...' : 'Sign In as Admin'}
              </button>
            </form>
          </>
        )}

        <footer
          className="mt-5 flex items-center justify-between border-t pt-4 text-xs"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <span>Invite-only · Passkey required</span>
          <Link href="/recovery/break-glass" className="hover:underline">
            Break-glass
          </Link>
        </footer>
      </section>
    </main>
  );
}
