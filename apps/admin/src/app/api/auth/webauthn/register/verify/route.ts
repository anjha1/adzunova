import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName, getHostCookieOptions } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const mfaCookieName = getAdminCookieName('mfa');
  const sessionCookieName = getAdminCookieName('session');
  const token =
    req.cookies.get(sessionCookieName)?.value || req.cookies.get(mfaCookieName)?.value;

  if (!token) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    response?: unknown;
    label?: string;
    isHardwareKey?: boolean;
  };

  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const { status, data } = await callAdminApi<{
    verified?: boolean;
    passkeyCount?: number;
    activatedSessionToken?: string;
    error?: string;
  }>('/internal/auth/webauthn/register/verify', {
    method: 'POST',
    body: {
      sessionToken: token,
      response: body.response,
      label: body.label || 'Security Key',
      isHardwareKey: Boolean(body.isHardwareKey),
      ipAddress: forwardedFor || 'unknown',
      userAgent: req.headers.get('user-agent') || undefined,
    },
  });

  if (status !== 200 || !data?.verified) {
    return NextResponse.json(
      { error: data?.error || 'Passkey registration failed.' },
      { status }
    );
  }

  const res = NextResponse.json({
    verified: true,
    passkeyCount: data.passkeyCount ?? 0,
    activated: Boolean(data.activatedSessionToken),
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
