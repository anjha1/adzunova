'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

export interface AuditLogQueryItem {
  id: string;
  seq: number | null;
  actorStaffId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILED';
  reason: string | null;
  correlationId: string | null;
  metadata: Record<string, unknown>;
  href: string | null;
  createdAt: string;
}

export function AuditLogView({
  initialItems,
  total,
  page,
  limit,
  filters,
}: {
  initialItems: AuditLogQueryItem[];
  total: number;
  page: number;
  limit: number;
  filters: {
    actorStaffId: string;
    action: string;
    targetType: string;
    targetId: string;
    outcome: string;
  };
}) {
  const router = useRouter();
  const [actorStaffId, setActorStaffId] = useState(filters.actorStaffId);
  const [action, setAction] = useState(filters.action);
  const [targetType, setTargetType] = useState(filters.targetType);
  const [targetId, setTargetId] = useState(filters.targetId);
  const [outcome, setOutcome] = useState(filters.outcome);

  function pushUrl(nextPage = 1) {
    const sp = new URLSearchParams();
    if (actorStaffId.trim()) sp.set('actorStaffId', actorStaffId.trim());
    if (action.trim()) sp.set('action', action.trim());
    if (targetType) sp.set('targetType', targetType);
    if (targetId.trim()) sp.set('targetId', targetId.trim());
    if (outcome) sp.set('outcome', outcome);
    if (nextPage > 1) sp.set('page', String(nextPage));
    router.push(`/audit${sp.toString() ? `?${sp.toString()}` : ''}`);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    pushUrl(1);
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Operations Audit Log</h1>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Append-only tamper-evident staff audit trail (`staff_audit_logs`) with redacted sensitive metadata.
        </p>
      </div>

      <form
        onSubmit={onSubmit}
        className="grid gap-3 rounded-2xl border p-4 md:grid-cols-6"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <input
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="Action (e.g. DISPUTE_)"
          className="rounded-lg border px-3 py-2 text-xs outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />
        <input
          value={actorStaffId}
          onChange={(e) => setActorStaffId(e.target.value)}
          placeholder="Actor Staff ID"
          className="rounded-lg border px-3 py-2 text-xs outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />
        <select
          value={targetType}
          onChange={(e) => setTargetType(e.target.value)}
          className="rounded-lg border px-3 py-2 text-xs outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Target Types</option>
          <option value="brand_profile">brand_profile</option>
          <option value="creator_profile">creator_profile</option>
          <option value="pay_booking">pay_booking</option>
          <option value="pay_dispute">pay_dispute</option>
          <option value="support_ticket">support_ticket</option>
          <option value="finance_approval_request">finance_approval_request</option>
          <option value="staff_account">staff_account</option>
        </select>
        <input
          value={targetId}
          onChange={(e) => setTargetId(e.target.value)}
          placeholder="Target ID"
          className="rounded-lg border px-3 py-2 text-xs outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />
        <select
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          className="rounded-lg border px-3 py-2 text-xs outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Outcomes</option>
          <option value="SUCCESS">SUCCESS</option>
          <option value="DENIED">DENIED</option>
          <option value="FAILED">FAILED</option>
        </select>
        <button
          type="submit"
          className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-medium text-white hover:bg-violet-500"
        >
          Filter Logs
        </button>
      </form>

      <div
        className="overflow-x-auto rounded-2xl border"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
              <th className="px-4 py-3 font-medium">Timestamp / Seq</th>
              <th className="px-4 py-3 font-medium">Actor</th>
              <th className="px-4 py-3 font-medium">Action</th>
              <th className="px-4 py-3 font-medium">Target</th>
              <th className="px-4 py-3 font-medium">Outcome</th>
              <th className="px-4 py-3 font-medium">Reason &amp; Metadata</th>
            </tr>
          </thead>
          <tbody>
            {initialItems.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center" style={{ color: 'var(--text-secondary)' }}>
                  No audit log entries match the current filters.
                </td>
              </tr>
            ) : (
              initialItems.map((l) => (
                <tr key={l.id} className="border-b last:border-0 align-top" style={{ borderColor: 'var(--border-subtle)' }}>
                  <td className="px-4 py-3 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                    <div>{new Date(l.createdAt).toLocaleString()}</div>
                    {l.seq !== null && <div className="text-[10px]">seq #{l.seq}</div>}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px]">{l.actorStaffId ?? 'SYSTEM'}</td>
                  <td className="px-4 py-3 font-semibold">{l.action}</td>
                  <td className="px-4 py-3">
                    {l.href ? (
                      <Link href={l.href} className="text-violet-700 hover:underline dark:text-violet-300">
                        {l.targetType}:{l.targetId}
                      </Link>
                    ) : (
                      <span>
                        {l.targetType}:{l.targetId}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        l.outcome === 'SUCCESS'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {l.outcome}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {l.reason && <div>{l.reason}</div>}
                    {Object.keys(l.metadata).length > 0 && (
                      <pre className="mt-1 max-w-md overflow-x-auto text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                        {JSON.stringify(l.metadata)}
                      </pre>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span>
          Page {page} of {totalPages} ({total} total entries)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => pushUrl(page - 1)}
            className="rounded-lg border px-3 py-1 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => pushUrl(page + 1)}
            className="rounded-lg border px-3 py-1 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
