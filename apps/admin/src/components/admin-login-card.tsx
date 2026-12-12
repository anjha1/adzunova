'use client';

import { useState } from 'react';

export type LoginUiState =
  | 'idle'
  | 'loading'
  | 'redirecting'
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
    detail: 'This account is not authorized to access the Adzunova Admin Console.',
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
    detail: 'This staff invitation has expired or has already been used. Request a new invitation.',
  },
  maintenance: {
    tone: 'info',
    title: 'Gateway maintenance',
    detail: 'The admin gateway is temporarily in maintenance mode. Please try again shortly.',
  },
  google_unreachable: {
    tone: 'warn',
    title: 'Google Sign-In unavailable',
    detail:
      'Google identity verification is currently unreachable. Authorized custodians may use the documented break-glass recovery procedure.',
  },
  passkey_required: {
    tone: 'info',
    title: 'Passkey verification required',
    detail: 'Complete your registered passkey challenge to establish your admin session.',
  },
  enrollment_required: {
    tone: 'info',
    title: 'Passkey enrollment required',
    detail: 'Enroll at least two passkeys (hardware security key required for Super Admin) before entering.',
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
  const isBusy = uiState === 'loading' || uiState === 'redirecting' || uiState === 'maintenance';
  const banner = STATE_BANNERS[uiState];

  function handleGoogleSignIn() {
    if (isBusy) return;
    setUiState('redirecting');
    const params = new URLSearchParams();
    if (inviteToken) {
      params.set('invite', inviteToken);
    }
    const query = params.toString();
    window.location.assign(`/api/auth/google/init${query ? `?${query}` : ''}`);
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-8">
      <section
        aria-labelledby="admin-gateway-heading"
        className="w-full max-w-md rounded-2xl border p-6 shadow-sm sm:p-8"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="mb-6 flex items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-sm font-bold tracking-wider"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            AZ
          </div>
          <div>
            <p
              className="text-xs font-semibold uppercase tracking-widest"
              style={{ color: 'var(--text-secondary)' }}
            >
              Adzunova Operations
            </p>
            <h1
              id="admin-gateway-heading"
              className="text-xl font-semibold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              Admin Gateway
            </h1>
          </div>
        </div>

        <p
          className="mb-6 rounded-lg border px-3.5 py-2.5 text-sm"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          Authorized personnel only. Activity is monitored.
        </p>

        {banner && (
          <div
            role="status"
            aria-live="polite"
            className="mb-6 rounded-lg border px-3.5 py-3 text-sm"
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
                Break-glass custody route: <code>/recovery/break-glass</code>
              </p>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={isBusy}
          className="flex min-h-[44px] w-full items-center justify-center gap-3 rounded-lg border px-4 py-2.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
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
            {uiState === 'redirecting'
              ? 'Redirecting to Google...'
              : uiState === 'loading'
                ? 'Verifying...'
                : 'Sign in with Google'}
          </span>
        </button>

        <footer
          className="mt-6 border-t pt-4 text-xs"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          Hardware-backed passkey verification is required after sign-in.
        </footer>
      </section>
    </main>
  );
}
