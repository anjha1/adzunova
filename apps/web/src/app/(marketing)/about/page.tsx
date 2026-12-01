import type { Metadata } from 'next';
import Link from 'next/link';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildPublicMetadata({
  title: 'About Adzunova',
  description:
    'Learn about Adzunova, an Udyam-registered creator-brand collaboration platform built on API-verified analytics and transparent agreements.',
  path: '/about',
});

export default function AboutPage() {
  return (
    <div className="max-w-4xl mx-auto px-4 desk:px-8 py-12 desk:py-16 text-foreground space-y-10">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'About', path: '/about' }])} />

      <header className="space-y-4 border-b border-border pb-8">
        <span className="inline-flex items-center px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
          About Adzunova
        </span>
        <h1 className="text-3xl desk:text-5xl font-black tracking-tight">
          Built for trustworthy creator–brand partnerships.
        </h1>
        <p className="text-base text-muted-foreground leading-relaxed max-w-2xl">
          Adzunova is a creator–brand collaboration workspace designed to replace guesswork and informal DMs with
          API-verified audience metrics, structured campaign briefs, and clear agreement records.
        </p>
      </header>

      <section className="grid grid-cols-1 desk:grid-cols-2 gap-6">
        <div className="p-6 rounded-2xl border border-border bg-card space-y-2">
          <h2 className="text-lg font-bold">How Verification Works</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Creators connect official social APIs with explicit, revocable read-only authorization. We never ask for
            account passwords and never fabricate engagement or reach numbers.
          </p>
        </div>
        <div className="p-6 rounded-2xl border border-border bg-card space-y-2">
          <h2 className="text-lg font-bold">Registered Enterprise</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Enterprise Name: <strong>ADZUNOVA</strong> · Udyam Registration:{' '}
            <span className="font-mono text-xs">UDYAM-BR-10-0083873</span> (Micro Enterprise · Services).
          </p>
        </div>
      </section>

      <section className="flex flex-wrap gap-3 pt-2">
        <Link href="/trust" className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 !text-white text-xs font-bold">
          Trust &amp; Safety
        </Link>
        <Link href="/for-brands" className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold">
          For Brands
        </Link>
        <Link href="/for-creators" className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold">
          For Creators
        </Link>
        <Link href="/contact" className="px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold">
          Contact Us
        </Link>
      </section>
    </div>
  );
}
