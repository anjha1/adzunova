'use client';

import { useRouter } from 'next/navigation';

export interface SystemHealthProbe {
  key: string;
  label: string;
  status: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'STALE' | 'UNCONFIGURED';
  detail: string;
  lastCheckedAt: string;
}

const BADGE_CLASSES: Record<SystemHealthProbe['status'], string> = {
  HEALTHY: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  DEGRADED: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  STALE: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  UNAVAILABLE: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  UNCONFIGURED: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
};

export function SystemHealthView({
  checkedAt,
  probes,
}: {
  checkedAt: string;
  probes: SystemHealthProbe[];
}) {
  const router = useRouter();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">System Health</h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Live probe status for databases, storage, email delivery, webhooks, and reconciliation · Checked{' '}
            {new Date(checkedAt).toLocaleString()}
          </p>
        </div>
        <button
          type="button"
          onClick={() => router.refresh()}
          className="rounded-lg border px-3 py-1.5 text-xs font-medium"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          Re-run Probes
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {probes.map((probe) => (
          <div
            key={probe.key}
            className="rounded-2xl border p-4 space-y-2"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{probe.label}</h2>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${BADGE_CLASSES[probe.status]}`}>
                {probe.status}
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {probe.detail}
            </p>
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Last checked: {new Date(probe.lastCheckedAt).toLocaleTimeString()}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
