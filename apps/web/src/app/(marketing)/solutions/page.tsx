import type { Metadata } from 'next';
import { AudienceTabs } from '@/components/marketing/audience-tabs';
import { ChaosToOrder } from '@/components/marketing/chaos-to-order';
import { V2EarlyAccess } from '@/components/marketing/v2-early-access';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildPublicMetadata({
  title: 'Solutions for Creators, Brands & Agencies',
  description:
    'Structured workflows for content creators, D2C brands, and agencies to manage briefs, deliverables, and verified partnerships.',
  path: '/solutions',
});

export default function SolutionsPage() {
  return (
    <div className="py-12">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Solutions', path: '/solutions' }])} />
      <div className="max-w-4xl mx-auto px-4 text-center mb-12">
        <h1 className="text-4xl desk:text-5xl font-extrabold text-[var(--color-fg-primary)] tracking-tight mb-4">
          Solutions for every partner.
        </h1>
        <p className="text-base desk:text-lg text-[var(--color-fg-secondary)] max-w-2xl mx-auto">
          Whether you&apos;re a creator monetizing an audience or an enterprise managing hundreds of influencer deliverables.
        </p>
      </div>

      <AudienceTabs />
      <ChaosToOrder />
      <V2EarlyAccess />
    </div>
  );
}
