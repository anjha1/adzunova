import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { SupportTicketDetailView, type SupportTicketDetail } from '@/components/support-ticket-detail-view';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';

async function SupportTicketDetailContent({
  params,
}: {
  params: Promise<{ ticketId: string }>;
}) {
  const context = await requireServerAdminContext();
  if (!context.permissions.includes('support:read')) {
    redirect('/unauthorized');
  }

  const { ticketId } = await params;
  const res = await callAdminApi<SupportTicketDetail>('/internal/ops/support/tickets/detail', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, ticketId },
  });

  if (!res.data) {
    notFound();
  }

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[
        { label: 'Support Tickets', href: '/support/tickets' },
        { label: res.data.ticketId },
      ]}
      title={`Ticket ${res.data.ticketId}`}
    >
      <SupportTicketDetailView context={context} ticket={res.data} />
    </AdminPortalShell>
  );
}

export default function SupportTicketDetailPage({
  params,
}: {
  params: Promise<{ ticketId: string }>;
}) {
  return (
    <Suspense fallback={<div className="p-8 text-sm">Loading support ticket…</div>}>
      <SupportTicketDetailContent params={params} />
    </Suspense>
  );
}
