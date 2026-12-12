import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { AdminConsoleShell } from '@/components/admin-console-shell';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

interface IntrospectPayload {
  ok?: boolean;
  session?: {
    id: string;
    stepUpActive: boolean;
    stepUpUntil: string | null;
    idleExpiresAt: string;
    expiresAt: string;
  };
  staff?: {
    id: string;
    email: string;
    displayName: string;
    primaryRole: string;
    status: string;
  };
  passkeyCount?: number;
  activeSessionsCount?: number;
}

async function AuthenticatedAdminView() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(getAdminCookieName('session'))?.value;

  if (!sessionToken) {
    redirect('/login');
  }

  let data: IntrospectPayload | null = null;

  try {
    const res = await callAdminApi<IntrospectPayload>('/internal/auth/session/introspect', {
      method: 'POST',
      body: {
        sessionToken,
        allowedStates: ['ACTIVE'],
        touchIdle: true,
      },
    });
    if (res.status === 200 && res.data?.ok) {
      data = res.data;
    }
  } catch {
    data = null;
  }

  if (!data?.ok || !data.staff || !data.session) {
    redirect('/login');
  }

  return (
    <AdminConsoleShell
      staff={data.staff}
      session={data.session}
      passkeyCount={data.passkeyCount ?? 0}
      activeSessionsCount={data.activeSessionsCount ?? 1}
    />
  );
}

export default function AdminRootPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center p-6 text-sm">
          Verifying admin session...
        </main>
      }
    >
      <AuthenticatedAdminView />
    </Suspense>
  );
}
