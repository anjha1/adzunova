'use client';

import Link from 'next/link';

export default function PortalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div
      className="rounded-2xl border p-6 space-y-4"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-widest text-rose-600 dark:text-rose-300">
          Unable to Load Section
        </p>
        <h2 className="text-lg font-semibold">Operations request failed or timed out</h2>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {error.message || 'The Operations API did not respond in time. Your session is still active.'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
        >
          Retry
        </button>
        <Link
          href="/"
          className="rounded-lg border px-4 py-2 text-xs font-medium"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          Back to Dashboard
        </Link>
      </div>
    </div>
  );
}
