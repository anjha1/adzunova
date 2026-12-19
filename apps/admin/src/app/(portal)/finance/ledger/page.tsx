import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { FinanceLedgerView } from '@/components/finance-ledger-view';
import type { LedgerEntryRecord } from '@/components/finance-payment-detail-view';

interface LedgerPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? '' : v ?? '';
}

async function FinanceLedgerContent({ searchParams }: LedgerPageProps) {
  const context = await requireServerAdminContext();
  const sp = await searchParams;

  if (!context.permissions.includes('finance:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Finance' }, { label: 'Ledger' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission (`finance:read`) to view the Ledger.
        </div>
      </AdminPortalShell>
    );
  }

  const q = getStr(sp.q);
  const bookingId = getStr(sp.bookingId);
  const accountCode = getStr(sp.accountCode);
  const page = Math.max(1, Number(getStr(sp.page) || '1') || 1);
  const limit = 20;

  const res = await callAdminApi<{
    items: LedgerEntryRecord[];
    total: number;
    page: number;
    limit: number;
  }>('/internal/ops/finance/ledger', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      q: q || undefined,
      bookingId: bookingId || undefined,
      accountCode: accountCode || undefined,
      page,
      limit,
    },
  });

  const ok = res.status === 200 && res.data !== null;
  const data = ok && res.data ? res.data : { items: [], total: 0, page, limit };

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Finance' }, { label: 'Ledger' }]}
      title="Immutable Double-Entry Ledger"
      subtitle="Posted accounting journals with per-currency debit/credit balance validation."
    >
      <FinanceLedgerView
        items={data.items}
        total={data.total}
        page={data.page}
        limit={data.limit}
        initialFilters={{ q, bookingId, accountCode }}
      />
    </AdminPortalShell>
  );
}

export default function FinanceLedgerPage(props: LedgerPageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Ledger…
        </div>
      }
    >
      <FinanceLedgerContent {...props} />
    </Suspense>
  );
}
