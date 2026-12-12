import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName, getHostCookieOptions } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const sessionCookieName = getAdminCookieName('session');
  const sessionToken = req.cookies.get(sessionCookieName)?.value;
  if (!sessionToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as { targetSessionId?: string };
  const { status, data } = await callAdminApi<{
    ok?: boolean;
    revokedCurrent?: boolean;
    error?: string;
  }>('/internal/auth/security/sessions/revoke', {
    method: 'POST',
    body: {
      sessionToken,
      targetSessionId: body.targetSessionId,
    },
  });

  const res = NextResponse.json(data ?? { error: 'Failed' }, { status });
  if (status === 200 && data?.revokedCurrent) {
    res.cookies.set(sessionCookieName, '', getHostCookieOptions(0));
  }
  return res;
}
