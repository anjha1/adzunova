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
