import Link from 'next/link';

export default function UnauthorizedPage() {
  return (
    <div
      className="rounded-2xl border p-6 space-y-3"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <p className="text-xs font-semibold uppercase tracking-widest text-rose-600 dark:text-rose-300">
        Access Denied
      </p>
      <h1 className="text-lg font-semibold">Insufficient permissions</h1>
      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
        Your staff role does not include permission to access this operations workspace.
      </p>
      <Link
        href="/"
        className="inline-block rounded-lg border px-3 py-1.5 text-xs font-medium"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        Back to Dashboard
      </Link>
    </div>
  );
}
