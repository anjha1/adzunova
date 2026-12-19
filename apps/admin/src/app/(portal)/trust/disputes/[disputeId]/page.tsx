import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { DisputeDetailView, type DisputeDetailRecord } from '@/components/dispute-detail-view';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';

async function DisputeDetailContent({
  params,
}: {
  params: Promise<{ disputeId: string }>;
}) {
  const context = await requireServerAdminContext();
  if (!context.permissions.includes('disputes:read')) {
    redirect('/unauthorized');
  }

  const { disputeId } = await params;
  const res = await callAdminApi<DisputeDetailRecord>('/internal/ops/disputes/detail', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      disputeId,
    },
  });

  if (!res.data) {
    notFound();
  }

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[
        { label: 'Disputes', href: '/trust/disputes' },
        { label: res.data.disputeId },
      ]}
      title={`Dispute ${res.data.disputeId}`}
    >
      <DisputeDetailView context={context} dispute={res.data} />
    </AdminPortalShell>
  );
}

export default function DisputeDetailPage({
  params,
}: {
  params: Promise<{ disputeId: string }>;
}) {
  return (
    <Suspense fallback={<div className="p-8 text-sm">Loading dispute workspace…</div>}>
      <DisputeDetailContent params={params} />
    </Suspense>
  );
}
