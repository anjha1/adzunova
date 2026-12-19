import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { PortalRetryBanner } from '@/components/portal-state-views';
import {
  FinancePaymentsView,
  type PaymentDirectoryItem,
} from '@/components/finance-payments-view';

interface PaymentsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? '' : v ?? '';
}

async function FinancePaymentsContent({ searchParams }: PaymentsPageProps) {
  const context = await requireServerAdminContext();
  const sp = await searchParams;

  if (!context.permissions.includes('finance:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Finance' }, { label: 'Payments' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission (`finance:read`) to view Finance Payments.
        </div>
      </AdminPortalShell>
    );
  }

  const q = getStr(sp.q);
  const status = getStr(sp.status);
  const fundsProtectionStatus = getStr(sp.fundsProtectionStatus);
  const mode = getStr(sp.mode);
  const dateFrom = getStr(sp.dateFrom);
  const dateTo = getStr(sp.dateTo);
  const page = Math.max(1, Number(getStr(sp.page) || '1') || 1);
  const limit = 20;

  const res = await callAdminApi<{
    items: PaymentDirectoryItem[];
    total: number;
    page: number;
    limit: number;
  }>('/internal/ops/finance/payments', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      q: q || undefined,
      status: status || undefined,
      fundsProtectionStatus: fundsProtectionStatus || undefined,
      mode: mode === 'test' || mode === 'live' ? mode : undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      page,
      limit,
    },
  });

  const ok = res.status === 200 && res.data !== null;
  const data = ok && res.data ? res.data : { items: [], total: 0, page, limit };

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Finance' }, { label: 'Payments' }]}
      title="Finance Payments"
      subtitle="Trace payment attempts, provider references, funds protection, delivery eligibility, and settlement status."
    >
      {!ok && (
        <PortalRetryBanner
          title="Failed to load payments directory"
          detail={
            res.errorKind === 'timeout'
              ? 'Operations API timed out while querying payments.'
              : 'Operations API returned an error. Your session is still active.'
          }
        />
      )}
      <FinancePaymentsView
        items={data.items}
        total={data.total}
        page={data.page}
        limit={data.limit}
        initialFilters={{ q, status, fundsProtectionStatus, mode, dateFrom, dateTo }}
      />
    </AdminPortalShell>
  );
}

export default function FinancePaymentsPage(props: PaymentsPageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Finance Payments…
        </div>
      }
    >
      <FinancePaymentsContent {...props} />
    </Suspense>
  );
}
