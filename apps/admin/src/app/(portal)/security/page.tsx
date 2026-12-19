import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import {
  AdminSecurityPanel,
  type SecuritySummary,
} from '@/components/admin-security-panel';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

async function SecurityContent() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(getAdminCookieName('session'))?.value;
  if (!sessionToken) {
    redirect('/login');
  }

  let summary: SecuritySummary | null = null;
  try {
    const res = await callAdminApi<SecuritySummary>('/internal/auth/security/summary', {
      method: 'POST',
      body: { sessionToken },
    });
    if (res.status === 200 && res.data?.staff) {
      summary = res.data;
    }
  } catch {
    summary = null;
  }

  if (!summary) {
    redirect('/login');
  }

  return <AdminSecurityPanel initial={summary} />;
}

export default function AdminSecurityPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-6 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading security settings...
        </div>
      }
    >
      <SecurityContent />
    </Suspense>
  );
}
