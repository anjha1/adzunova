import type { NextRequest } from 'next/server';

export function getAdminCookieName(suffix: 'prelogin' | 'mfa' | 'session'): string {
  const isProd = process.env.NODE_ENV === 'production';
  return isProd ? `__Host-admin_${suffix}` : `admin_${suffix}`;
}

export function getHostCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function getAdminRequestOrigin(req: NextRequest): string {
  const explicitOrigin = process.env.ADMIN_ORIGIN?.trim().replace(/\/+$/, '');
  if (explicitOrigin) return explicitOrigin;

  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }

  return req.nextUrl.origin;
}
