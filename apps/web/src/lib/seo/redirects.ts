/**
 * redirects.ts
 * Central data-driven redirect & canonical host rules (Phase 1).
 */

export const CANONICAL_ORIGIN = 'https://adzunova.tech';
export const CANONICAL_HOST = 'adzunova.tech';

export const LEGACY_REDIRECT_HOSTS = new Set([
  'www.adzunova.tech',
  'adzunova-web.onrender.com',
  'adzunova-wk30.onrender.com',
  'adzunova.onrender.com',
]);

/**
 * Static path redirects (single-hop 308). No chains or loops allowed.
 */
export const STATIC_REDIRECTS: Record<string, string> = {
  '/signup': '/auth/creator/sign-up',
  '/login': '/auth/creator/sign-in',
  '/signin': '/auth/creator/sign-in',
  '/home': '/',
};

/**
 * Creator slug history redirects (populated when a creator renames their slug).
 */
export const SLUG_HISTORY_REDIRECTS: Record<string, string> = {};

const LOWERCASE_PUBLIC_PATHS = new Set([
  '/product',
  '/solutions',
  '/for-brands',
  '/for-creators',
  '/pricing',
  '/resources',
  '/trust',
  '/faq',
  '/privacy',
  '/terms',
  '/cookies',
  '/data-deletion',
]);

function isLocalDevHost(host: string): boolean {
  const h = host.split(':')[0].toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0';
}

export function resolveCanonicalRedirect(params: {
  host: string;
  proto: string;
  pathname: string;
  search: string;
}): string | null {
  const cleanHost = params.host.split(':')[0].toLowerCase();
  const isLocal = isLocalDevHost(cleanHost);

  const needsHostRedirect =
    !isLocal &&
    (LEGACY_REDIRECT_HOSTS.has(cleanHost) ||
      (cleanHost === CANONICAL_HOST && params.proto.toLowerCase() === 'http'));

  let targetPath = params.pathname;
  let pathChanged = false;

  const lower = targetPath.toLowerCase();
  if (STATIC_REDIRECTS[lower]) {
    targetPath = STATIC_REDIRECTS[lower];
    pathChanged = true;
  } else if (SLUG_HISTORY_REDIRECTS[lower]) {
    targetPath = SLUG_HISTORY_REDIRECTS[lower];
    pathChanged = true;
  } else if (targetPath !== lower && LOWERCASE_PUBLIC_PATHS.has(lower)) {
    targetPath = lower;
    pathChanged = true;
  }

  if (!needsHostRedirect && !pathChanged) {
    return null;
  }

  const origin = isLocal ? `${params.proto || 'http'}://${params.host}` : CANONICAL_ORIGIN;
  return `${origin}${targetPath}${params.search || ''}`;
}
