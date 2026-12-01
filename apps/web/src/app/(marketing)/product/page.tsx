import type { Metadata } from 'next';
import { HowItWorks } from '@/components/marketing/how-it-works';
import { ProductShowcase } from '@/components/marketing/product-showcase';
import { EarlyAccess } from '@/components/marketing/early-access';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildPublicMetadata({
  title: 'Platform Overview & Capabilities',
  description:
    'Explore the Adzunova creator collaboration lifecycle across verified discovery, campaign briefs, agreements, and deliverable tracking.',
  path: '/product',
});

export default function ProductPage() {
  return (
    <div className="py-12">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Product', path: '/product' }])} />
      <div className="max-w-4xl mx-auto px-4 text-center mb-12">
        <h1 className="text-4xl desk:text-5xl font-extrabold text-[var(--color-fg-primary)] tracking-tight mb-4">
          Complete Platform Tour
        </h1>
        <p className="text-base desk:text-lg text-[var(--color-fg-secondary)] max-w-2xl mx-auto">
          From first discovery query to final escrow settlement, see every phase of the Adzunova collaboration engine.
        </p>
      </div>

      <ProductShowcase />
      <HowItWorks />
      <EarlyAccess />
    </div>
  );
}
