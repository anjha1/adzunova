import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import {
  BookingsDirectoryView,
  type BookingDirectoryItem,
} from '@/components/bookings-directory-view';

interface BookingsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? '' : v ?? '';
}

async function BookingsPageContent({ searchParams }: BookingsPageProps) {
  const context = await requireServerAdminContext();
  const sp = await searchParams;

  if (!context.permissions.includes('bookings:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Offers & Bookings' }]}
        title="Access Denied"
        subtitle="Your role does not include bookings:read permission."
      >
        <div
          className="rounded-2xl border p-6 text-sm text-rose-300"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          You do not have permission to view Offers &amp; Bookings.
        </div>
      </AdminPortalShell>
    );
  }

  const q = getStr(sp.q);
  const status = getStr(sp.status);
  const brandId = getStr(sp.brandId);
  const creatorId = getStr(sp.creatorId);
  const dateFrom = getStr(sp.dateFrom);
  const dateTo = getStr(sp.dateTo);
  const sort = getStr(sp.sort) === 'updated_asc' ? 'updated_asc' : 'updated_desc';
  const page = Math.max(1, Number(getStr(sp.page) || '1') || 1);
  const limit = 20;

  const res = await callAdminApi<{
    items: BookingDirectoryItem[];
    total: number;
    page: number;
    limit: number;
  }>('/internal/ops/bookings', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      q: q || undefined,
      status: status || undefined,
      brandId: brandId || undefined,
      creatorId: creatorId || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      sort,
      page,
      limit,
    },
  });

  const ok = res.status === 200 && res.data !== null;
  const data = ok && res.data ? res.data : { items: [], total: 0, page, limit };

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Marketplace' }, { label: 'Offers & Bookings' }]}
      title="Offers & Bookings Explorer"
      subtitle="Search and investigate brand-creator collaborations, quote snapshots, agreements, payment attempts, and blockers."
    >
      {!ok && (
        <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          Failed to load bookings directory.
        </div>
      )}
      <BookingsDirectoryView
        items={data.items}
        total={data.total}
        page={data.page}
        limit={data.limit}
        initialFilters={{ q, status, brandId, creatorId, dateFrom, dateTo, sort }}
      />
    </AdminPortalShell>
  );
}

export default function BookingsPage(props: BookingsPageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Offers &amp; Bookings…
        </div>
      }
    >
      <BookingsPageContent {...props} />
    </Suspense>
  );
}
