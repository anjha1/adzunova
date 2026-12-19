import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { PortalRetryBanner } from '@/components/portal-state-views';
import { AdminDashboardView, type DashboardData } from '@/components/admin-dashboard-view';

async function AdminDashboardContent() {
  const context = await requireServerAdminContext();
  const dashboardRes = await callAdminApi<DashboardData>('/internal/ops/dashboard', {
    method: 'POST',
    body: { sessionToken: context.sessionToken },
  });

  const data: DashboardData =
    dashboardRes.status === 200 && dashboardRes.data
      ? dashboardRes.data
      : {
          counts: {
            pendingBrandReviews: null,
            pendingCreatorVerifications: null,
            pendingStaffInvitations: null,
            openApprovalRequests: null,
            openDisputes: null,
          },
          dataSourceStatus: {
            identityDb: 'UNAVAILABLE',
            paymentsDb: 'UNAVAILABLE',
            adminDb: 'UNAVAILABLE',
          },
          recentActivity: [],
        };

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Dashboard' }]}
      title="Operations Dashboard"
      subtitle={`Signed in as ${context.staff.displayName} (${context.staff.primaryRole})`}
    >
      {dashboardRes.status !== 200 && (
        <PortalRetryBanner
          title="Dashboard metrics unavailable"
          detail={
            dashboardRes.errorKind === 'timeout'
              ? 'Operations API timed out while loading dashboard metrics.'
              : 'Unable to reach Operations API for live dashboard counts.'
          }
        />
      )}
      <AdminDashboardView context={context} data={data} />
    </AdminPortalShell>
  );
}

export default function AdminHomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Adzunova Operations Portal…
        </div>
      }
    >
      <AdminDashboardContent />
    </Suspense>
  );
}
