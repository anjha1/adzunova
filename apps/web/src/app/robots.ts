import type { MetadataRoute } from 'next';
import { CANONICAL_ORIGIN } from '@/lib/seo/redirects';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/api/',
          '/creator/',
          '/brand/',
          '/admin/',
          '/data-deletion-status/',
        ],
      },
    ],
    sitemap: `${CANONICAL_ORIGIN}/sitemap.xml`,
    host: CANONICAL_ORIGIN,
  };
}
