import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import {
  FinanceReconciliationView,
  type ReconciliationItemRecord,
} from '@/components/finance-reconciliation-view';

async function FinanceReconciliationContent() {
  const context = await requireServerAdminContext();

  if (!context.permissions.includes('finance:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Finance' }, { label: 'Reconciliation' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission (`finance:read`) to view Reconciliation.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<{
    items: ReconciliationItemRecord[];
    total: number;
  }>('/internal/ops/finance/reconciliation', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, page: 1, limit: 30 },
  });

  const items = res.status === 200 && res.data ? res.data.items : [];

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Finance' }, { label: 'Reconciliation' }]}
      title="Payment Reconciliation Queue"
      subtitle="Investigate provider/ledger discrepancies with duplicate-safe rechecks and audited dispositions."
    >
      <FinanceReconciliationView context={context} items={items} />
    </AdminPortalShell>
  );
}

export default function FinanceReconciliationPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Reconciliation Queue…
        </div>
      }
    >
      <FinanceReconciliationContent />
    </Suspense>
  );
}
