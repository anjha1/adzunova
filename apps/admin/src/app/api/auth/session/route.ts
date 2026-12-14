import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

export async function GET(req: NextRequest) {
  const activeToken = req.cookies.get(getAdminCookieName('session'))?.value;
  const mfaToken = req.cookies.get(getAdminCookieName('mfa'))?.value;
  const token = activeToken || mfaToken;

  if (!token) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  try {
    const { status, data } = await callAdminApi<{
      ok?: boolean;
      session?: {
        id: string;
        state: string;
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
    }>('/internal/auth/session/introspect', {
      method: 'POST',
      body: {
        sessionToken: token,
        allowedStates: activeToken
          ? ['ACTIVE']
          : ['ENROLLMENT_REQUIRED', 'RECOVERY_REQUIRED', 'MFA_PENDING'],
        touchIdle: false,
      },
    });

    if (status !== 200 || !data?.ok) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }

    return NextResponse.json({ authenticated: true, ...data });
  } catch {
    return NextResponse.json({ authenticated: false }, { status: 503 });
  }
}
