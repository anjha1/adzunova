import type { Metadata } from 'next';
import Link from 'next/link';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';
import { GLOSSARY_TERMS } from '@/lib/seo/content-source';

export const metadata: Metadata = buildPublicMetadata({
  title: 'Creator Marketing Glossary',
  description:
    'Clear definitions for CPM, CPV, CPE, UGC, whitelisting, usage rights, exclusivity, and engagement rate for creators and brands.',
  path: '/glossary',
});

export default function GlossaryPage() {
  return (
    <div className="max-w-4xl mx-auto px-4 desk:px-8 py-12 desk:py-16 text-foreground space-y-10">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Glossary', path: '/glossary' }])} />

      <header className="space-y-3 border-b border-border pb-6">
        <span className="inline-flex items-center px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
          Glossary
        </span>
        <h1 className="text-3xl desk:text-5xl font-black tracking-tight">Creator Collaboration Glossary</h1>
        <p className="text-sm text-muted-foreground max-w-2xl">
          Standard terminology used across Adzunova campaign briefs, rate cards, and agreements.
        </p>
      </header>

      <dl className="grid grid-cols-1 desk:grid-cols-2 gap-5">
        {GLOSSARY_TERMS.map((item) => (
          <div key={item.term} className="p-5 rounded-2xl border border-border bg-card space-y-1.5">
            <dt className="text-base font-bold flex items-baseline gap-2">
              <span>{item.term}</span>
              <span className="text-xs font-normal text-muted-foreground">({item.fullName})</span>
            </dt>
            <dd className="text-xs text-muted-foreground leading-relaxed">{item.definition}</dd>
          </div>
        ))}
      </dl>

      <div className="pt-2 flex flex-wrap gap-3">
        <Link href="/tools" className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 !text-white text-xs font-bold">
          Try Engagement &amp; CPM Calculator
        </Link>
        <Link href="/blog" className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold">
          Read Guides
        </Link>
      </div>
    </div>
  );
}
