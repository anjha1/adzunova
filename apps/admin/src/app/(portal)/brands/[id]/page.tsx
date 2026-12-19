import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { BrandDetailView, type BrandDetailRecord } from '@/components/brand-detail-view';

async function BrandDetailContent({ params }: { params: Promise<{ id: string }> }) {
  const context = await requireServerAdminContext();
  const { id } = await params;

  if (!context.permissions.includes('brands:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Brands', href: '/brands' }, { label: 'Access Denied' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission to view brand details.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<BrandDetailRecord>('/internal/ops/brands/detail', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, userId: id },
  });

  if (res.status !== 200 || !res.data) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Brands', href: '/brands' }, { label: id }]}
        title="Brand Not Found"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          Unable to load brand record.
        </div>
      </AdminPortalShell>
    );
  }

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Brands', href: '/brands' }, { label: res.data.overview.companyName }]}
      title={res.data.overview.companyName}
      subtitle={res.data.overview.brandName ? `Brand: ${res.data.overview.brandName}` : undefined}
    >
      <BrandDetailView context={context} detail={res.data} />
    </AdminPortalShell>
  );
}

export default function BrandDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Brand Details…
        </div>
      }
    >
      <BrandDetailContent params={params} />
    </Suspense>
  );
}
