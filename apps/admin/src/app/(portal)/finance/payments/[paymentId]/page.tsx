import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import {
  FinancePaymentDetailView,
  type PaymentDetailRecord,
} from '@/components/finance-payment-detail-view';

async function FinancePaymentDetailContent({
  params,
}: {
  params: Promise<{ paymentId: string }>;
}) {
  const context = await requireServerAdminContext();
  const { paymentId: rawId } = await params;
  const paymentId = decodeURIComponent(rawId);

  if (!context.permissions.includes('finance:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Finance' }, { label: 'Payments', href: '/finance/payments' }, { label: 'Access Denied' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission (`finance:read`) to view payment details.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<PaymentDetailRecord>('/internal/ops/finance/payments/detail', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, paymentId },
  });

  if (res.status !== 200 || !res.data) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Finance' }, { label: 'Payments', href: '/finance/payments' }, { label: paymentId }]}
        title="Payment Not Found"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          Unable to load payment record.
        </div>
      </AdminPortalShell>
    );
  }

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[
        { label: 'Finance' },
        { label: 'Payments', href: '/finance/payments' },
        { label: res.data.payment.attemptId },
      ]}
      title={`Payment ${res.data.payment.attemptId}`}
      subtitle={`Booking ${res.data.payment.bookingId}`}
    >
      <FinancePaymentDetailView detail={res.data} />
    </AdminPortalShell>
  );
}

export default function FinancePaymentDetailPage({
  params,
}: {
  params: Promise<{ paymentId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Payment Details…
        </div>
      }
    >
      <FinancePaymentDetailContent params={params} />
    </Suspense>
  );
}
