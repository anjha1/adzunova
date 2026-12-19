import { Suspense, type ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { PortalApiUnavailableCard } from '@/components/portal-state-views';
import { getAuthenticatedAdminContext } from '@/lib/server-auth';

async function PortalAuthGate({ children }: { children: ReactNode }) {
  const result = await getAuthenticatedAdminContext();

  if (result.status === 'unauthenticated') {
    redirect('/login');
  }

  if (result.status === 'unavailable') {
    return <PortalApiUnavailableCard reason={result.reason} fullScreen />;
  }

  return <AdminPortalShell context={result.context}>{children}</AdminPortalShell>;
}

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div
          className="flex min-h-screen items-center justify-center text-sm"
          style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-secondary)' }}
        >
          Loading Adzunova Operations Portal…
        </div>
      }
    >
      <PortalAuthGate>{children}</PortalAuthGate>
    </Suspense>
  );
}
