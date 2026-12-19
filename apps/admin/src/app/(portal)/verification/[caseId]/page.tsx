import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import {
  VerificationCaseView,
  type VerificationCaseDetail,
} from '@/components/verification-case-view';

async function VerificationCaseContent({ params }: { params: Promise<{ caseId: string }> }) {
  const context = await requireServerAdminContext();
  const { caseId: rawCaseId } = await params;
  const caseId = decodeURIComponent(rawCaseId);

  const isBrand = caseId.startsWith('brand:');
  const isCreator = caseId.startsWith('creator:');
  const allowed =
    (isBrand && context.permissions.includes('brands:read')) ||
    (isCreator && context.permissions.includes('creators:read'));

  if (!allowed) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[
          { label: 'Verification Queue', href: '/verification' },
          { label: 'Access Denied' },
        ]}
        title="Access Denied"
      >
        <div
          className="rounded-2xl border p-6 text-sm text-rose-300"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          You do not have permission to view this verification case.
        </div>
      </AdminPortalShell>
    );
  }

  const res = await callAdminApi<VerificationCaseDetail>('/internal/ops/verification/detail', {
    method: 'POST',
    body: { sessionToken: context.sessionToken, caseId },
  });

  if (res.status !== 200 || !res.data) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[
          { label: 'Verification Queue', href: '/verification' },
          { label: caseId },
        ]}
        title="Verification Case Not Found"
      >
        <div
          className="rounded-2xl border p-6 text-sm text-rose-300"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          Unable to load verification case.
        </div>
      </AdminPortalShell>
    );
  }

  let staffOptions: Array<{ id: string; displayName: string; primaryRole: string }> = [];
  if (context.permissions.includes('staff:read')) {
    const staffRes = await callAdminApi<{
      staff: Array<{ id: string; displayName: string; primaryRole: string; status: string }>;
    }>('/internal/ops/staff', {
      method: 'POST',
      body: { sessionToken: context.sessionToken },
    });
    if (staffRes.status === 200 && staffRes.data?.staff) {
      staffOptions = staffRes.data.staff
        .filter((s) => s.status === 'ACTIVE')
        .map((s) => ({ id: s.id, displayName: s.displayName, primaryRole: s.primaryRole }));
    }
  }

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[
        { label: 'Verification Queue', href: '/verification' },
        { label: res.data.applicantName },
      ]}
      title={`Verification Case · ${res.data.applicantName}`}
      subtitle={res.data.subtitle}
    >
      <VerificationCaseView
        context={context}
        initialDetail={res.data}
        staffOptions={staffOptions}
      />
    </AdminPortalShell>
  );
}

export default function VerificationCasePage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Verification Case…
        </div>
      }
    >
      <VerificationCaseContent params={params} />
    </Suspense>
  );
}
