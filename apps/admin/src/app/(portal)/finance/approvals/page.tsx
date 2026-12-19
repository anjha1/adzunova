import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import {
  FinanceApprovalsView,
  type FinanceApprovalRecord,
} from '@/components/finance-approvals-view';

async function FinanceApprovalsContent() {
  const context = await requireServerAdminContext();

  if (!context.permissions.includes('finance:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Finance' }, { label: 'Approvals' }]}
        title="Access Denied"
      >
        <div className="rounded-2xl border p-6 text-sm text-rose-300" style={{ borderColor: 'var(--border-subtle)' }}>
          You do not have permission (`finance:read`) to view Refund &amp; Payout Approvals.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<{
    items: FinanceApprovalRecord[];
    total: number;
  }>('/internal/ops/finance/approvals', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, page: 1, limit: 30 },
  });

  const items = res.status === 200 && res.data ? res.data.items : [];

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Finance' }, { label: 'Refund & Payout Approvals' }]}
      title="Refund & Payout Approvals"
      subtitle="Maker-checker governed financial requests with version/amount binding and provider capability checks."
    >
      <FinanceApprovalsView context={context} items={items} />
    </AdminPortalShell>
  );
}

export default function FinanceApprovalsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Finance Approvals…
        </div>
      }
    >
      <FinanceApprovalsContent />
    </Suspense>
  );
}
