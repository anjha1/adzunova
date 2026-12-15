import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName, getHostCookieOptions } from '@/lib/cookies';

interface IntrospectResponse {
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
  legacyPasskeyCount?: number;
  webauthnRpId?: string;
  activeSessionsCount?: number;
}

export async function GET(req: NextRequest) {
  const sessionCookieName = getAdminCookieName('session');
  const mfaCookieName = getAdminCookieName('mfa');
  const activeToken = req.cookies.get(sessionCookieName)?.value;
  const mfaToken = req.cookies.get(mfaCookieName)?.value;

  if (!activeToken && !mfaToken) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  try {
    let clearStaleSession = false;

    if (activeToken) {
      const activeRes = await callAdminApi<IntrospectResponse>(
        '/internal/auth/session/introspect',
        {
          method: 'POST',
          body: {
            sessionToken: activeToken,
            allowedStates: ['ACTIVE'],
            touchIdle: false,
          },
        }
      );
      if (activeRes.status === 200 && activeRes.data?.ok) {
        return NextResponse.json({ authenticated: true, ...activeRes.data });
      }
      clearStaleSession = true;
    }

    if (mfaToken) {
      const mfaRes = await callAdminApi<IntrospectResponse>(
        '/internal/auth/session/introspect',
        {
          method: 'POST',
          body: {
            sessionToken: mfaToken,
            allowedStates: ['ENROLLMENT_REQUIRED', 'RECOVERY_REQUIRED', 'MFA_PENDING'],
            touchIdle: false,
          },
        }
      );
      if (mfaRes.status === 200 && mfaRes.data?.ok) {
        const res = NextResponse.json({ authenticated: true, ...mfaRes.data });
        if (clearStaleSession) {
          res.cookies.set(sessionCookieName, '', getHostCookieOptions(0));
        }
        return res;
      }
    }

    const res = NextResponse.json({ authenticated: false }, { status: 401 });
    if (clearStaleSession) {
      res.cookies.set(sessionCookieName, '', getHostCookieOptions(0));
    }
    return res;
  } catch {
    return NextResponse.json({ authenticated: false }, { status: 503 });
  }
}
