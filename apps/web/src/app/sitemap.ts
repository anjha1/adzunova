import type { MetadataRoute } from 'next';
import { INDEXABLE_STATIC_ROUTES } from '@/lib/seo/indexation';
import { CANONICAL_ORIGIN } from '@/lib/seo/redirects';
import { localContentSource } from '@/lib/seo/content-source';

export default function sitemap(): MetadataRoute.Sitemap {
  const staticEntries: MetadataRoute.Sitemap = INDEXABLE_STATIC_ROUTES.map((entry) => ({
    url: `${CANONICAL_ORIGIN}${entry.path === '/' ? '' : entry.path}`,
    lastModified: new Date(entry.lastModified),
    changeFrequency: entry.changeFrequency,
    priority: entry.priority,
  }));

  const blogEntries: MetadataRoute.Sitemap = localContentSource
    .listPublishedPosts()
    .filter((p) => !p.noindex)
    .map((p) => ({
      url: `${CANONICAL_ORIGIN}/blog/${p.slug}`,
      lastModified: new Date(p.dateModified || p.datePublished),
      changeFrequency: 'monthly',
      priority: 0.7,
    }));

  return [...staticEntries, ...blogEntries];
}
