import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName, getHostCookieOptions } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const mfaCookieName = getAdminCookieName('mfa');
  const sessionCookieName = getAdminCookieName('session');
  const preloginCookieName = getAdminCookieName('prelogin');
  const token =
    req.cookies.get(sessionCookieName)?.value || req.cookies.get(mfaCookieName)?.value;

  const body = (await req.json().catch(() => ({}))) as { everywhere?: boolean };

  if (token) {
    await callAdminApi('/internal/auth/logout', {
      method: 'POST',
      body: { sessionToken: token, everywhere: Boolean(body.everywhere) },
    }).catch(() => null);
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookieName, '', getHostCookieOptions(0));
  res.cookies.set(mfaCookieName, '', getHostCookieOptions(0));
  res.cookies.set(preloginCookieName, '', getHostCookieOptions(0));
  return res;
}
