import type { Metadata } from 'next';
import Link from 'next/link';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';
import { estimateReadingMinutes, localContentSource } from '@/lib/seo/content-source';

export const metadata: Metadata = buildPublicMetadata({
  title: 'Adzunova Blog — Creator & Brand Playbooks',
  description:
    'Guides on creator audience verification, structured campaign briefs, disclosure rules in India, and collaboration workflows.',
  path: '/blog',
});

export default function BlogIndexPage() {
  const posts = localContentSource.listPublishedPosts();

  return (
    <div className="max-w-5xl mx-auto px-4 desk:px-8 py-12 desk:py-16 text-foreground space-y-10">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Blog', path: '/blog' }])} />

      <header className="space-y-3 border-b border-border pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
            Adzunova Editorial
          </span>
          <a
            href="/blog/rss.xml"
            className="text-xs font-semibold text-muted-foreground hover:text-foreground underline"
          >
            RSS Feed
          </a>
        </div>
        <h1 className="text-3xl desk:text-5xl font-black tracking-tight">Creator &amp; Brand Guides</h1>
        <p className="text-sm desk:text-base text-muted-foreground max-w-2xl">
          Practical documentation on audience verification, campaign briefs, agreements, and creator-brand compliance.
        </p>
      </header>

      <div className="grid grid-cols-1 desk:grid-cols-3 gap-6">
        {posts.map((post) => (
          <article
            key={post.slug}
            className="p-6 rounded-2xl border border-border bg-card flex flex-col justify-between gap-4 hover:border-indigo-500/40 transition"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="font-semibold text-indigo-600 dark:text-indigo-400">{post.category}</span>
                <span>{`${estimateReadingMinutes(post)} min read`}</span>
              </div>
              <h2 className="text-lg font-bold leading-snug">
                <Link href={`/blog/${post.slug}`} className="hover:underline">
                  {post.title}
                </Link>
              </h2>
              <p className="text-xs text-muted-foreground leading-relaxed">{post.description}</p>
            </div>
            <div className="pt-3 border-t border-border flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{post.author.name}</span>
              <Link href={`/blog/${post.slug}`} className="font-bold text-indigo-600 dark:text-indigo-400">
                Read guide →
              </Link>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
