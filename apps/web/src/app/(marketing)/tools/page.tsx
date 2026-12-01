import type { Metadata } from 'next';
import Link from 'next/link';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';
import { EngagementCalculator } from '@/components/seo/engagement-calculator';

export const metadata: Metadata = buildPublicMetadata({
  title: 'Free Creator Engagement & CPM Calculator',
  description:
    'Calculate influencer engagement rate, CPM, and cost per engagement in INR with transparent formulas. Runs locally in your browser.',
  path: '/tools',
});

export default function ToolsPage() {
  return (
    <div className="max-w-4xl mx-auto px-4 desk:px-8 py-12 desk:py-16 text-foreground space-y-8">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Tools', path: '/tools' }])} />

      <header className="space-y-3 border-b border-border pb-6">
        <span className="inline-flex items-center px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
          Interactive Tools
        </span>
        <h1 className="text-3xl desk:text-5xl font-black tracking-tight">Engagement Rate &amp; CPM Calculator</h1>
        <p className="text-sm text-muted-foreground max-w-2xl">
          Estimate campaign efficiency using transparent formulas. Zero personal data is stored or sent to any server.
        </p>
      </header>

      <EngagementCalculator />

      <div className="flex flex-wrap gap-3 text-xs">
        <Link href="/glossary" className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted font-semibold">
          View Glossary Definitions
        </Link>
        <Link href="/blog" className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted font-semibold">
          Read Campaign Guides
        </Link>
      </div>
    </div>
  );
}
