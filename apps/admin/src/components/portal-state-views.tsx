'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

export function PortalContentLoading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      className="flex min-h-[280px] flex-col items-center justify-center gap-3 rounded-2xl border p-8 text-center"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-violet-500 border-t-transparent" />
      <p className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </p>
    </div>
  );
}

export function PortalRetryBanner({
  title = 'Failed to load data',
  detail = 'The Operations API timed out or returned an error. Your session is still active.',
}: {
  title?: string;
  detail?: string;
}) {
  const router = useRouter();
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
      <div>
        <strong className="font-semibold">{title}:</strong> {detail}
      </div>
      <button
        type="button"
        onClick={() => router.refresh()}
        className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 font-semibold hover:bg-rose-500/25"
      >
        Retry
      </button>
    </div>
  );
}

export function PortalApiUnavailableCard({
  reason,
  fullScreen = true,
}: {
  reason: string;
  fullScreen?: boolean;
}) {
  const router = useRouter();
  return (
    <div
      className={`flex items-center justify-center px-4 ${fullScreen ? 'min-h-screen' : 'min-h-[320px]'}`}
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      <div
        className="w-full max-w-md rounded-2xl border p-6 space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-300">
            Service Temporarily Unavailable
          </p>
          <h1 className="text-lg font-semibold">Unable to reach Operations API</h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {reason} Your session was not cleared.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => router.refresh()}
            className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
          >
            Retry
          </button>
          <Link
            href="/login"
            className="rounded-lg border px-4 py-2 text-xs font-medium"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Return to Sign In
          </Link>
        </div>
      </div>
    </div>
  );
}
