import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { SupportTicketsView, type SupportTicketItem } from '@/components/support-tickets-view';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';

async function SupportTicketsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireServerAdminContext();
  if (!context.permissions.includes('support:read')) {
    redirect('/unauthorized');
  }

  const sp = await searchParams;
  const viewRaw = typeof sp.view === 'string' ? sp.view : 'all';
  const view: 'all' | 'assigned' | 'unassigned' =
    viewRaw === 'assigned' || viewRaw === 'unassigned' ? viewRaw : 'all';
  const status = typeof sp.status === 'string' ? sp.status : '';
  const q = typeof sp.q === 'string' ? sp.q : '';
  const page = typeof sp.page === 'string' ? Math.max(1, Number(sp.page) || 1) : 1;

  const res = await callAdminApi<{
    items: SupportTicketItem[];
    total: number;
    page: number;
    limit: number;
  }>('/internal/ops/support/tickets', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      view,
      status: status || undefined,
      q: q || undefined,
      page,
      limit: 20,
    },
  });

  const data = res.data ?? { items: [], total: 0, page: 1, limit: 20 };

  return (
    <AdminPortalShell context={context} breadcrumbs={[{ label: 'Support' }, { label: 'Tickets' }]} title="Support Tickets">
      <SupportTicketsView
        initialItems={data.items}
        total={data.total}
        page={data.page}
        limit={data.limit}
        filters={{ view, status, q }}
      />
    </AdminPortalShell>
  );
}

export default function SupportTicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<div className="p-8 text-sm">Loading support tickets…</div>}>
      <SupportTicketsContent searchParams={searchParams} />
    </Suspense>
  );
}
