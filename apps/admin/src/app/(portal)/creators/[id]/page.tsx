import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { CreatorDetailView, type CreatorDetailRecord } from '@/components/creator-detail-view';

async function CreatorDetailContent({ params }: { params: Promise<{ id: string }> }) {
  const context = await requireServerAdminContext();
  const { id } = await params;

  if (!context.permissions.includes('creators:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Creators', href: '/creators' }, { label: 'Access Denied' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission to view creator details.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<CreatorDetailRecord>('/internal/ops/creators/detail', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, userId: id },
  });

  if (res.status !== 200 || !res.data) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Creators', href: '/creators' }, { label: id }]}
        title="Creator Not Found"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          Unable to load creator record.
        </div>
      </AdminPortalShell>
    );
  }

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Creators', href: '/creators' }, { label: res.data.overview.displayName }]}
      title={res.data.overview.displayName}
      subtitle={res.data.overview.handle ? `@${res.data.overview.handle}` : undefined}
    >
      <CreatorDetailView context={context} detail={res.data} />
    </AdminPortalShell>
  );
}

export default function CreatorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Creator Details…
        </div>
      }
    >
      <CreatorDetailContent params={params} />
    </Suspense>
  );
}
