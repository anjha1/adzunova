import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { BookingDetailView, type BookingDetailRecord } from '@/components/booking-detail-view';

async function BookingDetailContent({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const context = await requireServerAdminContext();
  const { bookingId: rawId } = await params;
  const bookingId = decodeURIComponent(rawId);

  if (!context.permissions.includes('bookings:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[
          { label: 'Offers & Bookings', href: '/marketplace/bookings' },
          { label: 'Access Denied' },
        ]}
        title="Access Denied"
      >
        <div
          className="rounded-2xl border p-6 text-sm text-rose-300"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          You do not have permission to inspect bookings.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<BookingDetailRecord>('/internal/ops/bookings/detail', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, bookingId },
  });

  if (res.status !== 200 || !res.data) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[
          { label: 'Offers & Bookings', href: '/marketplace/bookings' },
          { label: bookingId },
        ]}
        title="Booking Not Found"
      >
        <div
          className="rounded-2xl border p-6 text-sm text-rose-300"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          Unable to load booking record.
        </div>
      </AdminPortalShell>
    );
  }

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[
        { label: 'Offers & Bookings', href: '/marketplace/bookings' },
        { label: res.data.overview.bookingId },
      ]}
      title={res.data.overview.itemTitle}
      subtitle={`Booking ${res.data.overview.bookingId}`}
    >
      <BookingDetailView context={context} detail={res.data} />
    </AdminPortalShell>
  );
}

export default function BookingDetailPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Booking Details…
        </div>
      }
    >
      <BookingDetailContent params={params} />
    </Suspense>
  );
}
