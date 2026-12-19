import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { StaffDetailView, type StaffDetailData } from '@/components/staff-detail-view';

async function StaffDetailContent({ params }: { params: Promise<{ id: string }> }) {
  const context = await requireServerAdminContext();
  const { id } = await params;

  if (!context.permissions.includes('staff:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Portal Staff', href: '/staff' }, { label: 'Access Denied' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission to view staff details.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<StaffDetailData>('/internal/ops/staff/detail', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, staffId: id },
  });

  if (res.status !== 200 || !res.data) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Portal Staff', href: '/staff' }, { label: id }]}
        title="Staff Member Not Found"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          Unable to load staff record.
        </div>
      </AdminPortalShell>
    );
  }

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Portal Staff', href: '/staff' }, { label: res.data.staff.displayName }]}
      title={res.data.staff.displayName}
      subtitle={`${res.data.staff.primaryRole} · ${res.data.staff.status}`}
    >
      <StaffDetailView context={context} detail={res.data} />
    </AdminPortalShell>
  );
}

export default function StaffDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Staff Details…
        </div>
      }
    >
      <StaffDetailContent params={params} />
    </Suspense>
  );
}
