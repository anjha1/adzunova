import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { AuditLogView, type AuditLogQueryItem } from '@/components/audit-log-view';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';

async function AuditLogContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireServerAdminContext();
  if (!context.permissions.includes('audit:read')) {
    redirect('/unauthorized');
  }

  const sp = await searchParams;
  const actorStaffId = typeof sp.actorStaffId === 'string' ? sp.actorStaffId : '';
  const action = typeof sp.action === 'string' ? sp.action : '';
  const targetType = typeof sp.targetType === 'string' ? sp.targetType : '';
  const targetId = typeof sp.targetId === 'string' ? sp.targetId : '';
  const outcome = typeof sp.outcome === 'string' ? sp.outcome : '';
  const page = typeof sp.page === 'string' ? Math.max(1, Number(sp.page) || 1) : 1;

  const res = await callAdminApi<{
    items: AuditLogQueryItem[];
    total: number;
    page: number;
    limit: number;
  }>('/internal/ops/audit', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      actorStaffId: actorStaffId || undefined,
      action: action || undefined,
      targetType: targetType || undefined,
      targetId: targetId || undefined,
      outcome: outcome || undefined,
      page,
      limit: 25,
    },
  });

  const data = res.data ?? { items: [], total: 0, page: 1, limit: 25 };

  return (
    <AdminPortalShell context={context} breadcrumbs={[{ label: 'Governance' }, { label: 'Audit Log' }]} title="Operations Audit Log">
      <AuditLogView
        initialItems={data.items}
        total={data.total}
        page={data.page}
        limit={data.limit}
        filters={{ actorStaffId, action, targetType, targetId, outcome }}
      />
    </AdminPortalShell>
  );
}

export default function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<div className="p-8 text-sm">Loading audit logs…</div>}>
      <AuditLogContent searchParams={searchParams} />
    </Suspense>
  );
}
