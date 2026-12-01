import type { Metadata } from 'next';
import Link from 'next/link';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildPublicMetadata({
  title: 'Contact Adzunova',
  description:
    'Contact the Adzunova support team for creator onboarding, brand workspace inquiries, privacy requests, or technical assistance.',
  path: '/contact',
});

export default function ContactPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 desk:px-8 py-12 desk:py-16 text-foreground space-y-8">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Contact', path: '/contact' }])} />

      <header className="space-y-3 border-b border-border pb-6">
        <span className="inline-flex items-center px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
          Support &amp; Inquiries
        </span>
        <h1 className="text-3xl desk:text-5xl font-black tracking-tight">Contact Adzunova</h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Reach out to our team for onboarding help, brand workspace verification, or data privacy requests.
        </p>
      </header>

      <div className="p-6 rounded-2xl border border-border bg-card space-y-3">
        <h2 className="text-base font-bold">Email Support</h2>
        <p className="text-sm text-muted-foreground">
          General &amp; Workspace Support:{' '}
          <a href="mailto:support@adzunova.tech" className="font-semibold text-indigo-600 dark:text-indigo-400 underline">
            support@adzunova.tech
          </a>
        </p>
      </div>

      <div className="flex flex-wrap gap-3 text-xs">
        <Link href="/faq" className="px-3.5 py-2 rounded-lg border border-border bg-card hover:bg-muted font-semibold">
          Read FAQs
        </Link>
        <Link href="/data-deletion" className="px-3.5 py-2 rounded-lg border border-border bg-card hover:bg-muted font-semibold">
          Data Deletion Instructions
        </Link>
        <Link href="/privacy" className="px-3.5 py-2 rounded-lg border border-border bg-card hover:bg-muted font-semibold">
          Privacy Policy
        </Link>
        <Link href="/terms" className="px-3.5 py-2 rounded-lg border border-border bg-card hover:bg-muted font-semibold">
          Terms of Service
        </Link>
      </div>
    </div>
  );
}
