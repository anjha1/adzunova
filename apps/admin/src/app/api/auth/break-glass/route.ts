import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName, getHostCookieOptions } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    secretA?: string;
    secretB?: string;
    reason?: string;
  };

  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const { status, data } = await callAdminApi<{
    ok?: boolean;
    incidentId?: string;
    sessionToken?: string;
    expiresAt?: string;
    error?: string;
  }>('/internal/auth/break-glass/activate', {
    method: 'POST',
    body: {
      secretA: body.secretA,
      secretB: body.secretB,
      reason: body.reason,
      ipAddress: forwardedFor || 'unknown',
      userAgent: req.headers.get('user-agent') || undefined,
    },
  });

  if (status !== 200 || !data?.ok || !data.sessionToken) {
    return NextResponse.json(
      { error: data?.error || 'Break-glass activation denied.' },
      { status: status || 403 }
    );
  }

  const res = NextResponse.json({
    ok: true,
    incidentId: data.incidentId,
    expiresAt: data.expiresAt,
  });
  res.cookies.set(
    getAdminCookieName('session'),
    data.sessionToken,
    getHostCookieOptions(2 * 60 * 60)
  );
  return res;
}
