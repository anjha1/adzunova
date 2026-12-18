import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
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
      <AdminDashboardView context={context} data={data} />
    </AdminPortalShell>
  );
}

export default function AdminHomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center text-sm opacity-70">
          Loading Adzunova Operations Portal…
        </div>
      }
    >
      <AdminDashboardContent />
    </Suspense>
  );
}
