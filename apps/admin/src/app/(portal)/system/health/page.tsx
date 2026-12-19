import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { SystemHealthView, type SystemHealthProbe } from '@/components/system-health-view';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';

async function SystemHealthContent() {
  const context = await requireServerAdminContext();
  if (!context.permissions.includes('security:read')) {
    redirect('/unauthorized');
  }

  const res = await callAdminApi<{ checkedAt: string; probes: SystemHealthProbe[] }>(
    '/internal/ops/system/health',
    {
      method: 'POST',
      body: { sessionToken: context.sessionToken },
    }
  );

  const data = res.data ?? {
    checkedAt: new Date().toISOString(),
    probes: [],
  };

  return (
    <AdminPortalShell context={context} breadcrumbs={[{ label: 'System' }, { label: 'System Health' }]} title="System Health">
      <SystemHealthView checkedAt={data.checkedAt} probes={data.probes} />
    </AdminPortalShell>
  );
}

export default function SystemHealthPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm">Running system health probes…</div>}>
      <SystemHealthContent />
    </Suspense>
  );
}
