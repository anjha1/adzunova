import type { Metadata } from 'next';
import { ChaosToOrder } from '@/components/marketing/chaos-to-order';
import { CampaignPreviewSection } from '@/components/marketing/campaign-preview-section';
import { EarlyAccess } from '@/components/marketing/early-access';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildPublicMetadata({
  title: 'For Brands & Agencies — Influencer Infrastructure',
  description:
    'Discover API-verified creators, standardize campaign briefs and agreements, and review deliverables in real time on Adzunova.',
  path: '/for-brands',
});

export default function ForBrandsPage() {
  return (
    <div className="py-12">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'For Brands', path: '/for-brands' }])} />
      <div className="max-w-4xl mx-auto px-4 text-center mb-12">
        <h1 className="text-4xl desk:text-5xl font-extrabold text-[var(--color-fg-primary)] tracking-tight mb-4">
          Eliminate chaos in creator marketing.
        </h1>
        <p className="text-base desk:text-lg text-[var(--color-fg-secondary)] max-w-2xl mx-auto">
          Replace messy spreadsheets and DMs with verified talent search, smart contracts, and real-time deliverables review.
        </p>
      </div>

      <ChaosToOrder />
      <CampaignPreviewSection />
      <EarlyAccess />
    </div>
  );
}
