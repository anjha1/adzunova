import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import {
  getAdminCookieName,
  getAdminRequestOrigin,
  getHostCookieOptions,
} from '@/lib/cookies';

export async function GET(req: NextRequest) {
  const origin = getAdminRequestOrigin(req);
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const oauthError = req.nextUrl.searchParams.get('error');

  const preloginCookieName = getAdminCookieName('prelogin');
  const preLoginToken = req.cookies.get(preloginCookieName)?.value;

  const clearAndRedirect = (targetPath: string) => {
    const res = NextResponse.redirect(new URL(targetPath, origin));
    res.cookies.set(preloginCookieName, '', getHostCookieOptions(0));
    return res;
  };

  if (oauthError || !code || !state || !preLoginToken) {
    return clearAndRedirect('/login?state=denied');
  }

  try {
    const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    const { status, data } = await callAdminApi<{
      nextStep?: 'enroll' | 'passkey' | 'recovery';
      sessionToken?: string;
      errorCode?: string;
    }>('/internal/auth/google/callback', {
      method: 'POST',
      body: {
        code,
        state,
        preLoginToken,
        ipAddress: forwardedFor || 'unknown',
        userAgent: req.headers.get('user-agent') || undefined,
      },
    });

    if (status !== 200 || !data?.sessionToken || !data?.nextStep) {
      const errState = data?.errorCode || 'denied';
      return clearAndRedirect(`/login?state=${encodeURIComponent(errState)}`);
    }

    const nextPath =
      data.nextStep === 'enroll'
        ? '/enroll'
        : data.nextStep === 'recovery'
          ? '/recovery/passkey'
          : '/challenge';

    const res = NextResponse.redirect(new URL(nextPath, origin));
    res.cookies.set(preloginCookieName, '', getHostCookieOptions(0));
    res.cookies.set(getAdminCookieName('session'), '', getHostCookieOptions(0));
    res.cookies.set(
      getAdminCookieName('mfa'),
      data.sessionToken,
      getHostCookieOptions(600)
    );
    return res;
  } catch {
    return clearAndRedirect('/login?state=google_unreachable');
  }
}
