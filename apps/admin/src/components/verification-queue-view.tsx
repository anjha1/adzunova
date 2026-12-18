'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';

export interface VerificationQueueItem {
  caseId: string;
  entityType: 'BRAND' | 'CREATOR';
  entityId: string;
  applicantName: string;
  subtitle: string;
  submittedAt: string;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  reviewState: 'PENDING' | 'IN_REVIEW' | 'AWAITING_EVIDENCE' | 'NEEDS_SECOND_REVIEW' | 'APPROVED' | 'REJECTED';
  riskLevel: 'STANDARD' | 'HIGH';
  requiresSecondReview: boolean;
  nextAction: string;
  href: string;
}

interface VerificationQueueViewProps {
  items: VerificationQueueItem[];
  total: number;
  page: number;
  limit: number;
  viewCounts: {
    all: number;
    assigned: number;
    unassigned: number;
    awaiting_evidence: number;
    second_review: number;
  };
  initialFilters: {
    view: string;
    q: string;
    entityType: string;
    reviewState: string;
    assignee: string;
    sort: string;
  };
}

const STATE_BADGE: Record<VerificationQueueItem['reviewState'], string> = {
  PENDING: 'bg-amber-500/15 text-amber-300',
  IN_REVIEW: 'bg-sky-500/15 text-sky-300',
  AWAITING_EVIDENCE: 'bg-orange-500/15 text-orange-300',
  NEEDS_SECOND_REVIEW: 'bg-violet-500/20 text-violet-300',
  APPROVED: 'bg-emerald-500/15 text-emerald-300',
  REJECTED: 'bg-rose-500/15 text-rose-300',
};

export function VerificationQueueView({
  items,
  total,
  page,
  limit,
  viewCounts,
  initialFilters,
}: VerificationQueueViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [q, setQ] = useState(initialFilters.q);
  const [entityType, setEntityType] = useState(initialFilters.entityType);
  const [reviewState, setReviewState] = useState(initialFilters.reviewState);
  const [assignee, setAssignee] = useState(initialFilters.assignee);
  const [sort, setSort] = useState(initialFilters.sort || 'submitted_desc');

  const navigateWithParams = (overrides: Record<string, string>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(overrides)) {
      if (v.trim()) params.set(k, v.trim());
      else params.delete(k);
    }
    router.push(`/verification?${params.toString()}`);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    navigateWithParams({
      q,
      entityType,
      reviewState,
      assignee,
      sort,
      page: '1',
    });
  };

  const handleReset = () => {
    setQ('');
    setEntityType('');
    setReviewState('');
    setAssignee('');
    setSort('submitted_desc');
    router.push('/verification');
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const activeView = initialFilters.view || 'all';

  const views = [
    { key: 'all', label: `All Cases (${viewCounts.all})` },
    { key: 'assigned', label: `Assigned to Me (${viewCounts.assigned})` },
    { key: 'unassigned', label: `Unassigned (${viewCounts.unassigned})` },
    { key: 'awaiting_evidence', label: `Awaiting Evidence (${viewCounts.awaiting_evidence})` },
    { key: 'second_review', label: `Needs Second Review (${viewCounts.second_review})` },
  ];

  return (
    <div className="space-y-4">
      {/* Queue View Tabs */}
      <div className="flex flex-wrap gap-2">
        {views.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => navigateWithParams({ view: v.key === 'all' ? '' : v.key, page: '1' })}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeView === v.key ? 'bg-violet-600 text-white' : 'border hover:bg-white/5'
            }`}
            style={activeView !== v.key ? { borderColor: 'var(--border-subtle)' } : undefined}
          >
            {v.label}
          </button>
        ))}
      </div>

      {/* Filters */}
      <form
        onSubmit={handleSubmit}
        className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2 lg:grid-cols-6"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search applicant, ID, website…"
          className="rounded-lg border px-3 py-2 text-sm outline-none lg:col-span-2"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />

        <select
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Entities</option>
          <option value="BRAND">Brands</option>
          <option value="CREATOR">Creators</option>
        </select>

        <select
          value={reviewState}
          onChange={(e) => setReviewState(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Review States</option>
          <option value="PENDING">PENDING</option>
          <option value="IN_REVIEW">IN_REVIEW</option>
          <option value="AWAITING_EVIDENCE">AWAITING_EVIDENCE</option>
          <option value="NEEDS_SECOND_REVIEW">NEEDS_SECOND_REVIEW</option>
          <option value="APPROVED">APPROVED</option>
          <option value="REJECTED">REJECTED</option>
        </select>

        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="submitted_desc">Newest Submitted</option>
          <option value="submitted_asc">Oldest Submitted</option>
        </select>

        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-500"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Reset
          </button>
        </div>
      </form>

      {/* Queue Table */}
      <div
        className="rounded-2xl border overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {items.length === 0 ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            No verification cases matched your current queue filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Applicant</th>
                  <th className="px-4 py-3 font-medium">Entity</th>
                  <th className="px-4 py-3 font-medium">Submitted</th>
                  <th className="px-4 py-3 font-medium">Owner</th>
                  <th className="px-4 py-3 font-medium">Review State</th>
                  <th className="px-4 py-3 font-medium">Next Action</th>
                  <th className="px-4 py-3 font-medium text-right">Case</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.caseId} className="border-b last:border-0 hover:bg-white/5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-4 py-3">
                      <Link href={item.href} className="font-semibold text-violet-300 hover:underline">
                        {item.applicantName}
                      </Link>
                      <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {item.subtitle || item.entityId}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="rounded border border-white/10 px-2 py-0.5 font-medium">
                        {item.entityType}
                      </span>
                      {item.riskLevel === 'HIGH' && (
                        <span className="ml-1.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                          HIGH RISK
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                      {new Date(item.submittedAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {item.assignedToName ? (
                        <span>{item.assignedToName}</span>
                      ) : (
                        <span style={{ color: 'var(--text-secondary)' }}>Unassigned</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${STATE_BADGE[item.reviewState]}`}>
                        {item.reviewState}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {item.nextAction}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={item.href}
                        className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:bg-white/10"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Review
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span>
          Showing page {page} of {totalPages} ({total} total cases)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => navigateWithParams({ page: String(page - 1) })}
            className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => navigateWithParams({ page: String(page + 1) })}
            className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
