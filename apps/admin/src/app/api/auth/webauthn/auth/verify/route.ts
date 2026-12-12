import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName, getHostCookieOptions } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const mfaCookieName = getAdminCookieName('mfa');
  const sessionCookieName = getAdminCookieName('session');
  const body = (await req.json().catch(() => ({}))) as {
    purpose?: 'authentication' | 'step_up';
    response?: unknown;
  };
  const purpose = body.purpose === 'step_up' ? 'step_up' : 'authentication';
  const token =
    purpose === 'step_up'
      ? req.cookies.get(sessionCookieName)?.value
      : req.cookies.get(mfaCookieName)?.value;

  if (!token) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const { status, data } = await callAdminApi<{
    verified?: boolean;
    activatedSessionToken?: string;
    stepUpUntil?: string;
    error?: string;
  }>('/internal/auth/webauthn/auth/verify', {
    method: 'POST',
    body: {
      sessionToken: token,
      purpose,
      response: body.response,
      ipAddress: forwardedFor || 'unknown',
      userAgent: req.headers.get('user-agent') || undefined,
    },
  });

  if (status !== 200 || !data?.verified) {
    return NextResponse.json(
      { error: data?.error || 'Passkey verification failed.' },
      { status }
    );
  }

  const res = NextResponse.json({
    verified: true,
    stepUpUntil: data.stepUpUntil ?? null,
  });

  if (data.activatedSessionToken) {
    res.cookies.set(mfaCookieName, '', getHostCookieOptions(0));
    res.cookies.set(
      sessionCookieName,
      data.activatedSessionToken,
      getHostCookieOptions(8 * 60 * 60)
    );
  }

  return res;
}
