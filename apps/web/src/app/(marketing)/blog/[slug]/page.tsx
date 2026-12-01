import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';
import { CANONICAL_ORIGIN } from '@/lib/seo/redirects';
import { estimateReadingMinutes, localContentSource } from '@/lib/seo/content-source';

interface BlogPageProps {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams() {
  return localContentSource.listPublishedPosts().map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: BlogPageProps): Promise<Metadata> {
  const { slug } = await params;
  const post = localContentSource.getPostBySlug(slug);
  if (!post) {
    return { title: 'Article Not Found', robots: { index: false, follow: false } };
  }
  const base = buildPublicMetadata({
    title: post.title,
    description: post.description,
    path: `/blog/${post.slug}`,
  });
  return {
    ...base,
    ...(post.noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function BlogArticlePage({ params }: BlogPageProps) {
  const { slug } = await params;
  const post = localContentSource.getPostBySlug(slug);
  if (!post) notFound();

  const allPosts = localContentSource.listPublishedPosts();
  const related = allPosts
    .filter((p) => p.slug !== post.slug)
    .sort((a, b) => {
      const overlapA = a.tags.filter((t) => post.tags.includes(t)).length;
      const overlapB = b.tags.filter((t) => post.tags.includes(t)).length;
      return overlapB - overlapA;
    })
    .slice(0, 2);

  const articleJsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.description,
    datePublished: post.datePublished,
    dateModified: post.dateModified || post.datePublished,
    url: `${CANONICAL_ORIGIN}/blog/${post.slug}`,
    author: {
      '@type': 'Person',
      name: post.author.name,
    },
    publisher: {
      '@type': 'Organization',
      name: 'Adzunova',
      url: CANONICAL_ORIGIN,
    },
  };

  return (
    <article className="max-w-3xl mx-auto px-4 desk:px-8 py-12 desk:py-16 text-foreground space-y-8">
      <JsonLdScript data={articleJsonLd} />
      <JsonLdScript
        data={buildBreadcrumbJsonLd([
          { name: 'Home', path: '/' },
          { name: 'Blog', path: '/blog' },
          { name: post.title, path: `/blog/${post.slug}` },
        ])}
      />

      <header className="space-y-4 border-b border-border pb-6">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Link href="/blog" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
            ← All Guides
          </Link>
          <span>·</span>
          <span>{post.category}</span>
          <span>·</span>
          <span>{`${estimateReadingMinutes(post)} min read`}</span>
        </div>
        <h1 className="text-3xl desk:text-4xl font-black tracking-tight leading-tight">{post.title}</h1>
        <p className="text-base text-muted-foreground leading-relaxed">{post.description}</p>
        <div className="text-xs text-muted-foreground flex flex-wrap gap-4 pt-1">
          <span>{`By ${post.author.name} (${post.author.role})`}</span>
          <span>{`Updated: ${(post.dateModified || post.datePublished).slice(0, 10)}`}</span>
          {post.reviewedBy && <span>{`Review status: ${post.reviewedBy}`}</span>}
        </div>
      </header>

      {post.disclaimer && (
        <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200">
          {post.disclaimer}
        </div>
      )}

      <nav aria-label="Table of contents" className="p-4 rounded-xl border border-border bg-card space-y-2">
        <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">In this guide</div>
        <ul className="space-y-1 text-xs">
          {post.sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium">
                {s.heading}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="space-y-8">
        {post.sections.map((sec) => (
          <section key={sec.id} id={sec.id} className="space-y-3">
            <h2 className="text-xl font-bold tracking-tight">{sec.heading}</h2>
            {sec.paragraphs.map((para, idx) => (
              <p key={idx} className="text-sm desk:text-base text-muted-foreground leading-relaxed">
                {para}
              </p>
            ))}
          </section>
        ))}
      </div>

      {post.sources.length > 0 && (
        <section className="p-5 rounded-xl border border-border bg-card space-y-2">
          <h2 className="text-sm font-bold">Primary Sources</h2>
          <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground">
            {post.sources.map((src) => (
              <li key={src.url}>
                <a href={src.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
                  {src.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {related.length > 0 && (
        <section className="pt-6 border-t border-border space-y-4">
          <h2 className="text-base font-bold">Related Guides</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {related.map((rel) => (
              <Link
                key={rel.slug}
                href={`/blog/${rel.slug}`}
                className="p-4 rounded-xl border border-border bg-card hover:border-indigo-500/40 transition block space-y-1"
              >
                <div className="text-xs font-bold">{rel.title}</div>
                <div className="text-[11px] text-muted-foreground line-clamp-2">{rel.description}</div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
