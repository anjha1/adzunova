import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from './admin-api-client';
import { getAdminCookieName } from './cookies';

export interface NavGroupItem {
  label: string;
  href: string;
  available: boolean;
}

export interface NavGroup {
  group: string;
  items: NavGroupItem[];
}

export interface AuthenticatedAdminContext {
  sessionToken: string;
  staff: {
    id: string;
    email: string;
    displayName: string;
    primaryRole: string;
    status: string;
  };
  session: {
    id: string;
    stepUpActive: boolean;
    stepUpUntil: string | null;
    idleExpiresAt: string;
    expiresAt: string;
  };
  permissions: string[];
  navGroups: NavGroup[];
  passkeyCount: number;
  activeSessionsCount: number;
}

export type ServerAdminSessionResult =
  | { status: 'ok'; context: AuthenticatedAdminContext }
  | { status: 'unauthenticated' }
  | { status: 'unavailable'; reason: string; httpStatus: number };

export class AdminApiUnavailableError extends Error {
  readonly httpStatus: number;
  constructor(message: string, httpStatus = 503) {
    super(message);
    this.name = 'AdminApiUnavailableError';
    this.httpStatus = httpStatus;
  }
}

export const getAuthenticatedAdminContext = cache(async (): Promise<ServerAdminSessionResult> => {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(getAdminCookieName('session'))?.value;
  if (!sessionToken) {
    return { status: 'unauthenticated' };
  }

  const res = await callAdminApi<{
    ok?: boolean;
    staff?: AuthenticatedAdminContext['staff'];
    session?: AuthenticatedAdminContext['session'];
    permissions?: string[];
    navGroups?: NavGroup[];
    passkeyCount?: number;
    activeSessionsCount?: number;
  }>('/internal/auth/session/introspect', {
    method: 'POST',
    body: { sessionToken, allowedStates: ['ACTIVE'], touchIdle: true },
    timeoutMs: 10_000,
  });

  if (res.errorKind === 'timeout' || res.errorKind === 'network' || res.status >= 500) {
    return {
      status: 'unavailable',
      reason:
        res.errorKind === 'timeout'
          ? 'Operations API timed out while verifying your session.'
          : 'Operations API is temporarily unreachable.',
      httpStatus: res.status || 503,
    };
  }

  if (res.status !== 200 || !res.data?.ok || !res.data.staff || !res.data.session) {
    return { status: 'unauthenticated' };
  }

  return {
    status: 'ok',
    context: {
      sessionToken,
      staff: res.data.staff,
      session: res.data.session,
      permissions: res.data.permissions ?? [],
      navGroups: res.data.navGroups ?? [],
      passkeyCount: res.data.passkeyCount ?? 0,
      activeSessionsCount: res.data.activeSessionsCount ?? 1,
    },
  };
});

export async function requireServerAdminContext(): Promise<AuthenticatedAdminContext> {
  const result = await getAuthenticatedAdminContext();
  if (result.status === 'unauthenticated') {
    redirect('/login');
  }
  if (result.status === 'unavailable') {
    throw new AdminApiUnavailableError(result.reason, result.httpStatus);
  }
  return result.context;
}

export async function proxyOpsRequest(
  req: NextRequest,
  internalPath: string,
  extraBody?: Record<string, unknown>
) {
  const sessionToken = req.cookies.get(getAdminCookieName('session'))?.value;
  if (!sessionToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body =
    extraBody ?? ((await req.json().catch(() => ({}))) as Record<string, unknown>);
  const { status, data } = await callAdminApi<Record<string, unknown>>(internalPath, {
    method: 'POST',
    body: { ...body, sessionToken },
  });

  return NextResponse.json(data ?? { error: 'Request failed' }, { status });
}
