import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import {
  FinanceReceiptsView,
  type ReceiptDocumentRecord,
} from '@/components/finance-receipts-view';

async function FinanceReceiptsContent() {
  const context = await requireServerAdminContext();

  if (!context.permissions.includes('finance:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Finance' }, { label: 'Receipts & Tax' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission (`finance:read`) to view Receipts &amp; Tax documents.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<{
    items: ReceiptDocumentRecord[];
    total: number;
  }>('/internal/ops/finance/receipts', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, page: 1, limit: 30 },
  });

  const items = res.status === 200 && res.data ? res.data.items : [];

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Finance' }, { label: 'Receipts & Tax' }]}
      title="Receipts & Tax Documents"
      subtitle="Payment receipts and tax invoice configuration status."
    >
      <FinanceReceiptsView items={items} />
    </AdminPortalShell>
  );
}

export default function FinanceReceiptsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Receipts &amp; Tax…
        </div>
      }
    >
      <FinanceReceiptsContent />
    </Suspense>
  );
}
