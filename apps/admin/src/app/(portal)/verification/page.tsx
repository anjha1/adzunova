import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import {
  VerificationQueueView,
  type VerificationQueueItem,
} from '@/components/verification-queue-view';

interface VerificationPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? '' : v ?? '';
}

async function VerificationQueueContent({ searchParams }: VerificationPageProps) {
  const context = await requireServerAdminContext();
  const sp = await searchParams;

  const canReadAny =
    context.permissions.includes('brands:read') || context.permissions.includes('creators:read');

  if (!canReadAny) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Verification Queue' }]}
        title="Access Denied"
        subtitle="Your role does not include brand or creator read permissions."
      >
        <div
          className="rounded-2xl border p-6 text-sm text-rose-300"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          You do not have permission to view the Verification Queue.
        </div>
      </AdminPortalShell>
    );
  }

  const view = getStr(sp.view) || 'all';
  const q = getStr(sp.q);
  const entityType = getStr(sp.entityType);
  const reviewState = getStr(sp.reviewState);
  const assignee = getStr(sp.assignee);
  const sort = getStr(sp.sort) || 'submitted_desc';
  const page = Math.max(1, Number(getStr(sp.page) || '1') || 1);
  const limit = 20;

  const res = await callAdminApi<{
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
  }>('/internal/ops/verification', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      view: ['all', 'assigned', 'unassigned', 'awaiting_evidence', 'second_review'].includes(view)
        ? view
        : 'all',
      q: q || undefined,
      entityType: entityType === 'BRAND' || entityType === 'CREATOR' ? entityType : undefined,
      reviewState: reviewState || undefined,
      assignee: assignee || undefined,
      sort: sort === 'submitted_asc' ? 'submitted_asc' : 'submitted_desc',
      page,
      limit,
    },
  });

  const ok = res.status === 200 && res.data !== null;
  const data =
    ok && res.data
      ? res.data
      : {
          items: [],
          total: 0,
          page,
          limit,
          viewCounts: { all: 0, assigned: 0, unassigned: 0, awaiting_evidence: 0, second_review: 0 },
        };

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Verification Queue' }]}
      title={view === 'assigned' ? 'My Work Queue' : 'Verification Queue'}
      subtitle="Review brand and creator onboarding signals, claim cases, request evidence, and record audited decisions."
    >
      {!ok && (
        <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          Failed to load verification queue.
        </div>
      )}
      <VerificationQueueView
        items={data.items}
        total={data.total}
        page={data.page}
        limit={data.limit}
        viewCounts={data.viewCounts}
        initialFilters={{ view, q, entityType, reviewState, assignee, sort }}
      />
    </AdminPortalShell>
  );
}

export default function VerificationPage(props: VerificationPageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Verification Queue…
        </div>
      }
    >
      <VerificationQueueContent {...props} />
    </Suspense>
  );
}
