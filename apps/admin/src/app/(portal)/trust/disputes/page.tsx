import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { DisputesQueueView, type DisputeQueueItem } from '@/components/disputes-queue-view';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';

async function DisputesContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireServerAdminContext();
  if (!context.permissions.includes('disputes:read')) {
    redirect('/unauthorized');
  }

  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q : '';
  const status = typeof sp.status === 'string' ? sp.status : '';
  const category = typeof sp.category === 'string' ? sp.category : '';
  const assignee = typeof sp.assignee === 'string' ? sp.assignee : '';
  const bookingId = typeof sp.bookingId === 'string' ? sp.bookingId : '';
  const page = typeof sp.page === 'string' ? Math.max(1, Number(sp.page) || 1) : 1;

  const res = await callAdminApi<{
    items: DisputeQueueItem[];
    total: number;
    page: number;
    limit: number;
  }>('/internal/ops/disputes', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      q: q || undefined,
      status: status || undefined,
      category: category || undefined,
      assignee: assignee || undefined,
      bookingId: bookingId || undefined,
      page,
      limit: 20,
    },
  });

  const data = res.data ?? { items: [], total: 0, page: 1, limit: 20 };

  return (
    <AdminPortalShell context={context} breadcrumbs={[{ label: 'Trust & Safety' }, { label: 'Disputes' }]} title="Disputes">
      <DisputesQueueView
        initialItems={data.items}
        total={data.total}
        page={data.page}
        limit={data.limit}
        filters={{ q, status, category, assignee, bookingId }}
        currentStaffId={context.staff.id}
      />
    </AdminPortalShell>
  );
}

export default function DisputesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<div className="p-8 text-sm">Loading disputes queue…</div>}>
      <DisputesContent searchParams={searchParams} />
    </Suspense>
  );
}
