/**
 * indexation.ts
 * Central Indexation Matrix enforced across metadata, proxy headers, and sitemaps.
 */

export interface StaticRouteEntry {
  path: string;
  changeFrequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  priority: number;
  /** Real content-change timestamp (ISO 8601), never dynamic "now" */
  lastModified: string;
}

export const INDEXABLE_STATIC_ROUTES: readonly StaticRouteEntry[] = [
  { path: '/', changeFrequency: 'weekly', priority: 1.0, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/for-brands', changeFrequency: 'weekly', priority: 0.9, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/for-creators', changeFrequency: 'weekly', priority: 0.9, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/product', changeFrequency: 'weekly', priority: 0.85, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/solutions', changeFrequency: 'weekly', priority: 0.85, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/pricing', changeFrequency: 'weekly', priority: 0.8, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/resources', changeFrequency: 'weekly', priority: 0.75, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/blog', changeFrequency: 'weekly', priority: 0.8, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/glossary', changeFrequency: 'monthly', priority: 0.7, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/tools', changeFrequency: 'monthly', priority: 0.75, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/trust', changeFrequency: 'monthly', priority: 0.7, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/about', changeFrequency: 'monthly', priority: 0.7, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/contact', changeFrequency: 'monthly', priority: 0.65, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/faq', changeFrequency: 'monthly', priority: 0.65, lastModified: '2026-12-01T00:00:00.000Z' },
  { path: '/privacy', changeFrequency: 'yearly', priority: 0.4, lastModified: '2026-11-01T00:00:00.000Z' },
  { path: '/terms', changeFrequency: 'yearly', priority: 0.4, lastModified: '2026-11-01T00:00:00.000Z' },
  { path: '/cookies', changeFrequency: 'yearly', priority: 0.3, lastModified: '2026-11-01T00:00:00.000Z' },
  { path: '/data-deletion', changeFrequency: 'yearly', priority: 0.3, lastModified: '2026-11-01T00:00:00.000Z' },
];

export const NOINDEX_PREFIXES = [
  '/auth/',
  '/auth',
  '/creator/',
  '/creator',
  '/brand/',
  '/brand',
  '/admin/',
  '/admin',
  '/api/',
  '/verify/',
  '/data-deletion-status',
] as const;

export const TRACKING_OR_FILTER_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'ref',
  'redirect',
  'error',
  'sort',
  'filter',
  'q',
  'preview',
  'draft',
]);

export function isNoindexPath(pathname: string, searchParams?: URLSearchParams): boolean {
  const lower = pathname.toLowerCase();
  for (const prefix of NOINDEX_PREFIXES) {
    if (lower === prefix || lower.startsWith(prefix)) {
      return true;
    }
  }
  if (searchParams) {
    for (const key of searchParams.keys()) {
      if (TRACKING_OR_FILTER_PARAMS.has(key.toLowerCase())) {
        return true;
      }
    }
  }
  return false;
}
