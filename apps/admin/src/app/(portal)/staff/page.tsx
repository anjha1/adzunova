import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { StaffDirectoryView, type StaffDirectoryData } from '@/components/staff-directory-view';

interface StaffPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? '' : v ?? '';
}

async function StaffPageContent({ searchParams }: StaffPageProps) {
  const context = await requireServerAdminContext();
  const sp = await searchParams;
  const tabParam = getStr(sp.tab);
  const initialTab =
    tabParam === 'invitations' || tabParam === 'approvals'
      ? 'invitations'
      : tabParam === 'roles'
      ? 'roles'
      : tabParam === 'reviews'
      ? 'reviews'
      : 'directory';

  if (!context.permissions.includes('staff:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Portal Staff' }]}
        title="Access Denied"
        subtitle="Your role does not include staff:read permission."
      >
        <div
          className="rounded-2xl border p-6 text-sm text-rose-300"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          You do not have permission to view Portal Staff &amp; Governance.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<StaffDirectoryData>('/internal/ops/staff', {
    method: 'POST',
    body: { sessionToken: context.sessionToken },
  });

  const ok = res.status === 200 && res.data !== null;
  const data: StaffDirectoryData = ok && res.data ? res.data : { staff: [], invitations: [] };

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Portal Staff' }]}
      title="Portal Staff & Governance"
      subtitle="Invite @adzunova.tech staff, enforce dual-control approvals, and manage roles and access."
    >
      {!ok && (
        <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          Failed to load staff directory.
        </div>
      )}
      <StaffDirectoryView context={context} data={data} initialTab={initialTab} />
    </AdminPortalShell>
  );
}

export default function StaffPage(props: StaffPageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Portal Staff…
        </div>
      }
    >
      <StaffPageContent {...props} />
    </Suspense>
  );
}
