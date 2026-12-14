import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import {
  getAdminCookieName,
  getAdminRequestOrigin,
  getHostCookieOptions,
} from '@/lib/cookies';

export async function GET(req: NextRequest) {
  const inviteToken = req.nextUrl.searchParams.get('invite') || undefined;
  const origin = getAdminRequestOrigin(req);

  try {
    const { status, data } = await callAdminApi<{
      authUrl?: string;
      preLoginToken?: string;
      errorCode?: string;
    }>('/internal/auth/google/init', {
      method: 'POST',
      body: inviteToken ? { inviteToken } : {},
    });

    if (status !== 200 || !data?.authUrl || !data?.preLoginToken) {
      return NextResponse.redirect(
        new URL(`/login?state=${encodeURIComponent(data?.errorCode || 'google_unreachable')}`, origin)
      );
    }

    const res = NextResponse.redirect(data.authUrl);
    res.cookies.set(
      getAdminCookieName('prelogin'),
      data.preLoginToken,
      getHostCookieOptions(300)
    );
    return res;
  } catch {
    return NextResponse.redirect(new URL('/login?state=google_unreachable', origin));
  }
}
