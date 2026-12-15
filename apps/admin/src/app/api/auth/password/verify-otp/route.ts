import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName, getHostCookieOptions } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    email?: string;
    otpCode?: string;
  };
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  const { status, data } = await callAdminApi<{
    nextStep?: 'enroll' | 'passkey' | 'recovery';
    sessionToken?: string;
    errorCode?: string;
  }>('/internal/auth/password/verify-otp', {
    method: 'POST',
    body: {
      email: body.email,
      otpCode: body.otpCode,
      ipAddress: forwardedFor || 'unknown',
      userAgent: req.headers.get('user-agent') || undefined,
    },
  });

  if (status !== 200 || !data?.sessionToken || !data?.nextStep) {
    return NextResponse.json(
      { errorCode: data?.errorCode || 'invalid_otp' },
      { status: status || 401 }
    );
  }

  const nextPath =
    data.nextStep === 'enroll'
      ? '/enroll'
      : data.nextStep === 'recovery'
        ? '/recovery/passkey'
        : '/challenge';
  const res = NextResponse.json({ ok: true, nextPath });
  res.cookies.set(getAdminCookieName('session'), '', getHostCookieOptions(0));
  res.cookies.set(
    getAdminCookieName('mfa'),
    data.sessionToken,
    getHostCookieOptions(600)
  );
  return res;
}
