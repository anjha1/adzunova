import { NextResponse } from 'next/server';
import { localContentSource } from '@/lib/seo/content-source';
import { CANONICAL_ORIGIN } from '@/lib/seo/redirects';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function GET() {
  const posts = localContentSource.listPublishedPosts().filter((p) => !p.noindex);
  const items = posts
    .map(
      (p) => `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>${CANONICAL_ORIGIN}/blog/${p.slug}</link>
      <guid isPermaLink="true">${CANONICAL_ORIGIN}/blog/${p.slug}</guid>
      <pubDate>${new Date(p.datePublished).toUTCString()}</pubDate>
      <description>${escapeXml(p.description)}</description>
    </item>`
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Adzunova Blog</title>
    <link>${CANONICAL_ORIGIN}/blog</link>
    <description>Creator and brand collaboration guides from Adzunova</description>
    <language>en-in</language>
${items}
  </channel>
</rss>`;

  return new NextResponse(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
